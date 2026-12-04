// AI 引擎多路路由：主引擎健康状态机 + 兜底供应商按序轮询。
//
// 背景（2026-10-18 实测）：免费中转无 SLA——cli 中转晚高峰 0/5 可用，
// 黑与白同时段也挂。策略：
//   1. 主引擎（用户配置，如 cli 中转）连续失败达阈值 → 熔断（open）
//   2. 熔断期间调用直接走兜底列表（按序轮询，第一家成功即用），
//      不再空等主引擎超时
//   3. 冷却 TTL 过期 → 下一次调用自动重新探测主引擎（half-open → 成功即恢复）
//   4. 全部失败 → 抛最后错误，由上层 fallbackToRules 回退模板版建议
//
// 状态机：healthy --连续失败N次--> open --TTL过期--> half-open --成功--> healthy
//                                                      \--失败--> open（重新计时）
import { normalizeAiEngineConfig } from './aiEngineConfig.mjs';

// 兜底引擎配置解析：过滤残缺项（缺 baseUrl/apiKey/model 任一即无效）
export function normalizeFallbackEngines(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map(item => {
      const out = {
        provider: String(item?.provider || 'openai-compatible').trim(),
        baseUrl: String(item?.baseUrl || '').trim(),
        apiKey: String(item?.apiKey || '').trim(),
        model: String(item?.model || '').trim(),
      };
      // 2026-10-31：支持每个兜底引擎独立超时与输出上限。
      // 动机：主模型可能是「慢但强」的重推理模型（单次 77~270s），而兜底模型
      // 5~10s 就能出结果 —— 必须能「主引擎给长超时、兜底引擎快速失败切换」。
      // 未配置时不注入，保持继承主配置，向后兼容旧配置。
      const t = Number(item?.timeoutMs);
      if (Number.isFinite(t) && t >= 1000) out.timeoutMs = Math.floor(t);
      const m = Number(item?.maxTokens);
      if (Number.isFinite(m) && m >= 1) out.maxTokens = Math.floor(m);
      return out;
    })
    .filter(e => e.baseUrl && e.apiKey && e.model);
}

// 判断错误是否计入熔断（超时/网络类抖动才计，业务性 4xx 可计入但不单独区分，简化处理）
function isEngineFailure(err) {
  return !!err;
}

// 创建路由器。primary/fallbacks 为 { name, call() -> {text} } 形态（依赖注入便于测试）。
export function createEngineRouter({
  primary,
  fallbacks = [],
  failureThreshold = 2,
  cooldownMs = 10 * 60 * 1000,
}) {
  let consecutiveFailures = 0;
  let openUntil = 0; // 熔断截止时间戳；0 表示未熔断
  let lastError = null;
  let totalCalls = 0;
  let fallbackCalls = 0;
  let recoveredAt = null;

  const state = () => {
    if (openUntil > 0 && Date.now() >= openUntil) return 'half-open';
    if (openUntil > 0) return 'open';
    return 'healthy';
  };

  async function callOnce(engine, args = {}) {
    const result = await engine.call(args);
    return { engineName: engine.name, ...result };
  }

  async function call(args = {}) {
    totalCalls++;
    const st = state();

    // 熔断中：直接走兜底，不碰主引擎
    if (st === 'open') {
      return callFallbacks(args);
    }

    // healthy / half-open：先试主引擎
    try {
      const r = await callOnce(primary, args);
      // 成功：恢复健康
      if (st === 'half-open') recoveredAt = new Date();
      consecutiveFailures = 0;
      openUntil = 0;
      return r;
    } catch (err) {
      lastError = err;
      if (!isEngineFailure(err)) throw err;
      consecutiveFailures++;
      if (consecutiveFailures >= failureThreshold) {
        openUntil = Date.now() + cooldownMs;
        // 保留 consecutiveFailures 供可观测；half-open 探测失败时重新累计
      }
      return callFallbacks(args);
    }
  }

  async function callFallbacks(args = {}) {
    if (!fallbacks.length) {
      throw lastError || new Error('no_fallback_engines');
    }
    fallbackCalls++;
    let lastErr = null;
    for (const fb of fallbacks) {
      try {
        return await callOnce(fb, args);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('all_fallbacks_failed');
  }

  return {
    call,
    status() {
      return {
        state: state(),
        consecutiveFailures,
        openUntil: openUntil > 0 ? new Date(openUntil) : null,
        lastError: lastError ? String(lastError.message || lastError).slice(0, 120) : null,
        primary: primary?.name || '',
        fallbacks: fallbacks.map(f => f.name),
        totalCalls,
        fallbackCalls,
        recoveredAt,
      };
    },
  };
}

// —— 生产装配：从配置生成主引擎 + 兜底引擎适配器 ——
// requestFn 形态：(engineCfg, { systemPrompt, userContent }) => Promise<{text, provider?}>（注入 aiAdviceLlm.requestProviderJson）
export function buildEngineAdapters(cfg, requestFn) {
  const makeEngine = (name, engineCfg) => ({
    name,
    async call({ systemPrompt, userContent }) {
      const r = await requestFn(engineCfg, { systemPrompt, userContent });
      return {
        text: r?.text,
        provider: r?.provider,
        engineModel: engineCfg.model,
        // 2026-10-31：透传 finish_reason/usage，供上层识别「推理耗尽预算、正文为空」
        finishReason: r?.finishReason || '',
        usage: r?.usage || null,
      };
    },
  });
  const primary = makeEngine('primary:' + (cfg.model || ''), cfg);
  const fallbacks = normalizeFallbackEngines(cfg.fallbacks).map((f, i) =>
    makeEngine('fallback' + (i + 1) + ':' + f.model, normalizeAiEngineConfig({ ...cfg, ...f }))
  );
  return { primary, fallbacks };
}
