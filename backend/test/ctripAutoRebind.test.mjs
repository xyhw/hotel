// backend/test/ctripAutoRebind.test.mjs
// 携程采集失败 → 自动重绑（2026-10-28 用户需求：采集失败自动发起重新绑定）。
//
// 背景：登录态失效时携程的表现常是「房态接口 35s 不返回」（TIMEOUT）而非显式登录墙，
// authCode 为空 → 现有 handleCtripLoginExpired 永远不触发（历史日志零触发实锤）。
//
// 方案：连续可疑失败计数（≥3）→ 主动探测登录态（checkCtripLoginState）
//   → 确认 login_wall 才进 handleCtripLoginExpired（复用防轰炸/单飞/全局锁）；
//   → 探测正常则清零（网络抖动不误伤）；采集成功也清零。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { handleCtripSuspiciousFailure } from '../src/services/ctripSessionService.mjs';

const serviceSrc = readFileSync(new URL('../src/services/ctripSessionService.mjs', import.meta.url), 'utf8');
const queueSrc = readFileSync(new URL('../src/services/scrapeQueue.mjs', import.meta.url), 'utf8');
const modelSrc = readFileSync(new URL('../src/models/CtripSession.mjs', import.meta.url), 'utf8');

// 轻量内存 session 模型桩
function mkSessionModel() {
  const store = new Map();
  const M = {
    async findOne(q) {
      return store.get(String(q.userId)) || null;
    },
    async findOneAndUpdate(q, update, opts = {}) {
      const key = String(q.userId);
      const cur = store.get(key) || { userId: key, suspiciousFailCount: 0, status: 'active' };
      const next = { ...cur };
      if (update.$set) Object.assign(next, update.$set);
      if (update.$inc) for (const [k, v] of Object.entries(update.$inc)) next[k] = (next[k] || 0) + v;
      store.set(key, next);
      return opts.new ? next : cur;
    },
    _store: store,
  };
  return M;
}

const mkDeps = (over = {}) => ({
  sessionModel: mkSessionModel(),
  suspiciousThreshold: 3,
  probeLoginState: async () => ({ state: 'login_wall' }), // 默认探测=失效
  handleLoginExpired: async () => ({ ok: true, rebind: 'started' }),
  ...over,
});

describe('handleCtripSuspiciousFailure：连续可疑失败 → 主动探测 → 确认才重绑', () => {
  it('前 2 次失败只计数，不探测不重绑（单次抖动零成本）', async () => {
    const deps = mkDeps();
    const r1 = await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    const r2 = await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    assert.equal(r1.action, 'counted');
    assert.equal(r2.action, 'counted');
    assert.equal(deps.sessionModel._store.get('u1').suspiciousFailCount, 2);
  });

  it('达到阈值（默认 3）→ 主动探测；探测确认 login_wall → 触发自动重绑', async () => {
    const deps = mkDeps();
    const probed = [];
    const rebinds = [];
    deps.probeLoginState = async (args) => {
      probed.push(args);
      return { state: 'login_wall' };
    };
    deps.handleLoginExpired = async (args) => {
      rebinds.push(args);
      return { ok: true, rebind: 'started' };
    };
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    const r3 = await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);

    assert.equal(probed.length, 1, '第 3 次失败才探测');
    assert.equal(rebinds.length, 1, '确认失效后触发一次自动重绑');
    assert.equal(rebinds[0].userId, 'u1');
    assert.equal(r3.action, 'rebind_started');
    assert.equal(r3.ok, true);
  });

  it('探测结果是 logged_in（网络抖动误报）→ 不重绑，计数清零', async () => {
    const deps = mkDeps();
    const rebinds = [];
    deps.probeLoginState = async () => ({ state: 'logged_in' });
    deps.handleLoginExpired = async (args) => {
      rebinds.push(args);
      return { ok: true };
    };
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    const r3 = await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);

    assert.equal(rebinds.length, 0, '登录态正常时绝不重绑');
    assert.equal(r3.action, 'probe_ok_reset');
    assert.equal(deps.sessionModel._store.get('u1').suspiciousFailCount, 0, '计数须清零');
  });

  it('采集成功路径清零计数（recordCtripVerification ok → suspiciousFailCount=0）', async () => {
    const deps = mkDeps();
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    // 模拟成功：recordCtripVerification ok 分支须清零
    const { recordCtripVerification } = await import('../src/services/ctripSessionService.mjs');
    await recordCtripVerification('u1', 'ok', { sessionModel: deps.sessionModel });
    assert.equal(deps.sessionModel._store.get('u1').suspiciousFailCount, 0, '成功采集须清零可疑计数');
  });

  it('无 userId → 无操作不抛错', async () => {
    const r = await handleCtripSuspiciousFailure({ code: 'TIMEOUT' }, mkDeps());
    assert.equal(r.ok, false);
  });

  it('探测异常被捕获：计数保留，下次失败再试（不吞死循环也不丢线索）', async () => {
    const deps = mkDeps();
    deps.probeLoginState = async () => {
      throw new Error('probe crashed');
    };
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    const r3 = await handleCtripSuspiciousFailure({ userId: 'u1', code: 'TIMEOUT' }, deps);
    assert.equal(r3.action, 'probe_error');
    assert.ok(deps.sessionModel._store.get('u1').suspiciousFailCount >= 3, '探测异常不清零计数');
  });
});

describe('接入契约：队列失败钩子接入可疑失败计数', () => {
  it('scrapeQueue 失败路径（非登录墙类）调用 handleCtripSuspiciousFailure', () => {
    assert.match(queueSrc, /handleCtripSuspiciousFailure/, '队列失败钩子须接入');
  });

  it('模型有 suspiciousFailCount 字段', () => {
    assert.match(modelSrc, /suspiciousFailCount/, 'CtripSession 须有可疑失败计数字段');
  });

  it('TIMEOUT/SCRAPE_FAILED 类失败才计数（登录墙类走原有 authCode 快速路径，不双计）', () => {
    const m = queueSrc.match(/handleCtripSuspiciousFailure\(\{[^}]*\}/s);
    assert.ok(m, '须有调用');
    // 调用应发生在 authCode 分支之后（即非会话类失败的兜底路径）
    const callIdx = queueSrc.indexOf('handleCtripSuspiciousFailure');
    const authIdx = queueSrc.indexOf("authCode === 'CTRIP_LOGIN_WALL'");
    assert.ok(authIdx > 0 && callIdx > authIdx, '可疑计数应在登录墙快速路径之后（避免双计）');
  });
});
