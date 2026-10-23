// AI 引擎多路兜底：主引擎（cli 中转）健康状态机 + 兜底供应商轮询。
//
// 背景：免费中转无 SLA，任何时段可能过载（实测 cli 中转晚高峰 0/5 可用，
// 黑与白同时段也挂）。生产策略：主引擎连续失败自动熔断 → 期间直接走兜底
// 供应商列表（不浪费超时等待）→ TTL 过期后自动重新探测主引擎。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  createEngineRouter,
  normalizeFallbackEngines,
} from '../src/services/engineRouter.mjs';

// 轻量假引擎：可编程延迟/失败
function makeFakeEngine({ name, latencyMs = 10, failTimes = 0, text = '{"summary":"s"}' }) {
  let calls = 0;
  return {
    name,
    calls: () => calls,
    async call() {
      calls++;
      if (calls <= failTimes) {
        const err = new Error('timeout of 20000ms exceeded');
        err.code = 'ECONNABORTED';
        throw err;
      }
      await new Promise(r => setTimeout(r, latencyMs));
      return { text };
    },
  };
}

describe('normalizeFallbackEngines 配置解析', () => {
  it('过滤缺 baseUrl/apiKey/model 的残缺项', () => {
    const out = normalizeFallbackEngines([
      { baseUrl: 'http://a/v1', apiKey: 'k1', model: 'm1' },
      { baseUrl: '', apiKey: 'k', model: 'm' },   // 缺 baseUrl
      { baseUrl: 'http://b/v1', apiKey: '', model: 'm' }, // 缺 key
      { baseUrl: 'http://c/v1', apiKey: 'k', model: '' }, // 缺 model
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].baseUrl, 'http://a/v1');
  });

  it('非数组输入返回空数组', () => {
    assert.deepEqual(normalizeFallbackEngines(null), []);
    assert.deepEqual(normalizeFallbackEngines('x'), []);
    assert.deepEqual(normalizeFallbackEngines(undefined), []);
  });
});

describe('createEngineRouter 健康状态机与兜底', () => {
  it('主引擎健康时直接用主引擎', async () => {
    const primary = makeFakeEngine({ name: 'primary' });
    const fb1 = makeFakeEngine({ name: 'fb1' });
    const router = createEngineRouter({ primary, fallbacks: [fb1], failureThreshold: 2, cooldownMs: 1000 });
    const r = await router.call();
    assert.equal(r.engineName, 'primary');
    assert.equal(primary.calls(), 1);
    assert.equal(fb1.calls(), 0);
  });

  it('主引擎连续失败达阈值后熔断，后续调用直接走兜底（不再等主引擎超时）', async () => {
    const primary = makeFakeEngine({ name: 'primary', failTimes: 10, latencyMs: 200 });
    const fb1 = makeFakeEngine({ name: 'fb1', failTimes: 0 });
    const router = createEngineRouter({ primary, fallbacks: [fb1], failureThreshold: 2, cooldownMs: 10_000 });

    // 第 1、2 次：主引擎失败 → 兜底成功
    const t0 = Date.now();
    const r1 = await router.call();
    const r2 = await router.call();
    const elapsed = Date.now() - t0;
    assert.equal(r1.engineName, 'fb1');
    assert.equal(r2.engineName, 'fb1');
    assert.equal(primary.calls(), 2);
    // 熔断后第 3 次不应再打主引擎（省掉 200ms 模拟延迟）——总耗时应远小于 3×200
    const r3 = await router.call();
    assert.equal(r3.engineName, 'fb1');
    assert.equal(primary.calls(), 2, '熔断期间不应再调用主引擎');
    assert.ok(elapsed < 500, '熔断生效，不空等主引擎超时');
  });

  it('熔断 TTL 过期后自动恢复探测主引擎', async () => {
    const primary = makeFakeEngine({ name: 'primary', failTimes: 2, latencyMs: 5 });
    const fb1 = makeFakeEngine({ name: 'fb1' });
    const router = createEngineRouter({ primary, fallbacks: [fb1], failureThreshold: 2, cooldownMs: 50 });

    await router.call(); // primary 失败 → fb1（连续失败 1）
    await router.call(); // primary 失败 → fb1（连续失败 2 → 熔断）
    assert.equal(primary.calls(), 2);
    await router.call(); // 熔断中 → 直接 fb1
    assert.equal(primary.calls(), 2);
    await new Promise(r => setTimeout(r, 80)); // 等 TTL 过期
    const r4 = await router.call(); // 重新探测 primary（failTimes=2 已用完 → 成功）
    assert.equal(r4.engineName, 'primary', 'TTL 过期后应恢复主引擎');
    assert.equal(primary.calls(), 3);
  });

  it('兜底列表按序轮询，第一家成功即用', async () => {
    const primary = makeFakeEngine({ name: 'primary', failTimes: 99 });
    const fbDead = makeFakeEngine({ name: 'fb-dead', failTimes: 99 });
    const fbAlive = makeFakeEngine({ name: 'fb-alive' });
    const router = createEngineRouter({ primary, fallbacks: [fbDead, fbAlive], failureThreshold: 1, cooldownMs: 10_000 });
    const r = await router.call();
    assert.equal(r.engineName, 'fb-alive');
    assert.equal(fbDead.calls(), 1);
  });

  it('主引擎和所有兜底都失败时抛出最后一个错误（由上层 fallbackToRules 兜底）', async () => {
    const primary = makeFakeEngine({ name: 'primary', failTimes: 99 });
    const fb1 = makeFakeEngine({ name: 'fb1', failTimes: 99 });
    const router = createEngineRouter({ primary, fallbacks: [fb1], failureThreshold: 1, cooldownMs: 10_000 });
    await assert.rejects(() => router.call(), /timeout/);
  });

  it('熔断状态可查询（可观测）', async () => {
    const primary = makeFakeEngine({ name: 'primary', failTimes: 99 });
    const fb1 = makeFakeEngine({ name: 'fb1' });
    const router = createEngineRouter({ primary, fallbacks: [fb1], failureThreshold: 2, cooldownMs: 10_000 });
    let st = router.status();
    assert.equal(st.state, 'healthy');
    await router.call();
    await router.call();
    st = router.status();
    assert.equal(st.state, 'open');
    assert.equal(st.consecutiveFailures, 2);
    assert.equal(st.fallbacks.length, 1);
  });
});
