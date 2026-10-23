// src/services/outboundRetry.mjs
// 出站投递可靠性：发送失败自动退避重试，彻底失败进死信并点名。
//
// 为什么需要（2026-10-17 审查）：
//   告警私聊腿失败时只有一行 `console.warn('[alert] 单聊告警发送失败或用户未配对')`——
//   分不清「发送失败」与「用户未配对」，没有用户/门店/错误上下文，且完全无重试：
//   网络抖动、飞书限流、机器人短暂离线 → 一条告警永久丢失，用户永远不知道。
//   通知送达是本产品的核心价值，一次抖动不该等于一次丢失。
//
// 设计取舍：
//   - 只重试「真实发送失败」；配置缺失（未配对/无 webhook）重试也送不出去，只会刷日志
//   - 同 key 不重复入队：同一告警可能被多条链路触发，避免重复轰炸用户
//   - 默认 30s / 2min / 10min 三档退避，覆盖短时抖动；超过上限进死信
//   - 内存态：进程重启丢队列可接受（告警本身已入库，可重放）
//   - 定时器 unref：不阻碍进程退出

const DEFAULT_DELAYS_MS = [30 * 1000, 2 * 60 * 1000, 10 * 60 * 1000];
const MAX_DEAD_LETTERS = 100;
const MAX_RECENT = 30;

/** @type {Map<string, {key:string, send:Function, context:object, attempt:number, maxAttempts:number, delaysMs:number[], nextAt:number, lastError:string}>} */
const queue = new Map();
const deadLetters = [];
const recent = [];
const counters = { delivered: 0, failedAttempts: 0, enqueued: 0 };
let workerTimer = null;

/**
 * 判定一次推送结果是否值得重试。
 * @param {object|null} result 推送返回（{success, error, skipped, ok}）
 * @returns {boolean} true=真实发送失败，应重试
 */
export function shouldRetryResult(result) {
  if (!result) return false;
  if (result.success === true || result.ok === true) return false;
  // 配置缺失类：未配对、无群 webhook —— 重试也送不出去
  if (result.skipped) return false;
  return true;
}

function pushRecent(entry) {
  recent.unshift({ ...entry, at: new Date().toISOString() });
  if (recent.length > MAX_RECENT) recent.length = MAX_RECENT;
}

/**
 * 把一次失败的投递排入重试队列。
 * @param {object} opts
 * @param {string} opts.key 幂等键（同 key 未出队时不重复入队）
 * @param {function(): Promise<object>} opts.send 重试执行体（返回 {ok}|{success}|{skipped}）
 * @param {object} [opts.context] 排障上下文（userId/hotelName/ruleName 等）
 * @param {number} [opts.maxAttempts] 最大重试次数（不含首发），默认等于退避档数
 * @param {number[]} [opts.delaysMs] 退避间隔
 * @returns {{queued: boolean, reason?: string}}
 */
export function scheduleOutboundRetry({
  key,
  send,
  context = {},
  maxAttempts,
  delaysMs = DEFAULT_DELAYS_MS,
}) {
  if (!key || typeof send !== 'function') return { queued: false, reason: 'invalid_params' };
  if (queue.has(key)) return { queued: false, reason: 'already_queued' };

  const attempts = Number.isFinite(maxAttempts) && maxAttempts > 0 ? maxAttempts : delaysMs.length;
  queue.set(key, {
    key,
    send,
    context,
    attempt: 0,
    maxAttempts: attempts,
    delaysMs,
    nextAt: Date.now() + (delaysMs[0] ?? 30000),
    lastError: '',
  });
  counters.enqueued++;
  console.warn(
    `[outbound] 投递失败已排队重试 key=${key} 用户=${context.userId || '-'} 门店=${context.hotelName || '-'} 最多 ${attempts} 次`,
  );
  return { queued: true };
}

/**
 * 执行所有到期重试（测试直接调用；生产由 worker 定时调用）。
 * @param {number} [nowMs] 当前时间（测试可注入）
 */
export async function runDueRetries(nowMs = Date.now()) {
  const result = { attempted: 0, delivered: 0, failed: 0, dead: 0 };
  for (const [key, item] of [...queue]) {
    if (item.nextAt > nowMs) continue;
    result.attempted++;
    let outcome;
    try {
      outcome = await item.send();
    } catch (err) {
      outcome = { ok: false, error: err?.message || '重试异常' };
    }
    const ok = outcome?.ok === true || outcome?.success === true;
    if (ok) {
      queue.delete(key);
      counters.delivered++;
      result.delivered++;
      console.log(`[outbound] ✅ 重试送达 key=${key} 第 ${item.attempt + 1} 次重试`);
      pushRecent({ key, status: 'delivered', attempt: item.attempt + 1, context: item.context });
      continue;
    }

    // 重试中遇到配置缺失（如用户解绑了）→ 直接放弃，不再占用队列
    if (outcome?.skipped) {
      queue.delete(key);
      pushRecent({ key, status: 'abandoned', reason: String(outcome.skipped), context: item.context });
      continue;
    }

    item.attempt++;
    counters.failedAttempts++;
    item.lastError = outcome?.error || '未知错误';
    result.failed++;

    if (item.attempt >= item.maxAttempts) {
      queue.delete(key);
      result.dead++;
      const letter = {
        key,
        attempts: item.attempt,
        lastError: item.lastError,
        context: item.context,
        at: new Date().toISOString(),
      };
      deadLetters.unshift(letter);
      if (deadLetters.length > MAX_DEAD_LETTERS) deadLetters.length = MAX_DEAD_LETTERS;
      pushRecent({ key, status: 'dead', attempts: item.attempt, error: item.lastError, context: item.context });
      console.error(
        `[outbound] ❌ 投递彻底失败（死信）key=${key} 重试 ${item.attempt} 次 用户=${item.context.userId || '-'} 门店=${item.context.hotelName || '-'} 错误=${item.lastError}`,
      );
      continue;
    }

    const delay = item.delaysMs[Math.min(item.attempt, item.delaysMs.length - 1)];
    item.nextAt = nowMs + delay;
    console.warn(
      `[outbound] 第 ${item.attempt} 次重试失败 key=${key} 错误=${item.lastError}，${Math.round(delay / 1000)}s 后再试`,
    );
  }
  return result;
}

/** 可观测：队列积压、送达/死信计数与最近记录（接 /health 排障） */
export function getOutboundStats() {
  return {
    pending: queue.size,
    delivered: counters.delivered,
    enqueued: counters.enqueued,
    failedAttempts: counters.failedAttempts,
    deadLetterCount: deadLetters.length,
    deadLetters: deadLetters.slice(0, 10),
    recent: recent.slice(0, 10),
  };
}

/**
 * 启动周期重试 worker。
 * @param {object} [opts]
 * @param {number} [opts.intervalMs] 扫描间隔，默认 15s
 * @returns {function(): void} 停止函数
 */
export function startOutboundRetryWorker({ intervalMs = 15 * 1000 } = {}) {
  if (workerTimer) return () => stopOutboundRetryWorker();
  workerTimer = setInterval(() => {
    runDueRetries().catch((err) => console.error('[outbound] worker 执行异常:', err.message));
  }, intervalMs);
  // 不阻碍进程退出
  if (typeof workerTimer.unref === 'function') workerTimer.unref();
  console.log(`[outbound] 重试 worker 已启动（每 ${Math.round(intervalMs / 1000)}s 扫描）`);
  return () => stopOutboundRetryWorker();
}

export function stopOutboundRetryWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}

/** 测试钩子：清空全部状态 */
export function resetOutboundForTest() {
  queue.clear();
  deadLetters.length = 0;
  recent.length = 0;
  counters.delivered = 0;
  counters.failedAttempts = 0;
  counters.enqueued = 0;
  stopOutboundRetryWorker();
}
