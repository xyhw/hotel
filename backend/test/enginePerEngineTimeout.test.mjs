// backend/test/enginePerEngineTimeout.test.mjs
// TDD：兜底引擎支持独立超时/输出上限
//
// 背景（2026-10-31）：主模型换成重推理模型后单次要 77~270 秒，而备选模型（如
// gpt-5.6-luna）5~10 秒就能出结果。当前 normalizeFallbackEngines 只透传
// provider/baseUrl/apiKey/model，timeoutMs 被丢弃 → 所有引擎共用主配置超时。
// 结果：无法做到「主引擎给长超时、备选引擎快速失败切换」。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFallbackEngines, buildEngineAdapters } from '../src/services/engineRouter.mjs';
import { normalizeAiEngineConfig } from '../src/services/aiEngineConfig.mjs';

const CFG = {
  enabled: true,
  provider: 'openai-compatible',
  baseUrl: 'https://primary.example/v1',
  apiKey: 'k-primary',
  model: 'slow-reasoning-model',
  temperature: 0.2,
  maxTokens: 4096,
  timeoutMs: 25000,
  fallbackToRules: true,
  outputMode: 'json',
  fallbacks: [],
};

describe('兜底引擎独立超时配置', () => {
  it('normalizeFallbackEngines 保留 timeoutMs 与 maxTokens（此前被丢弃）', () => {
    const out = normalizeFallbackEngines([
      { baseUrl: 'https://f1.example/v1', apiKey: 'k1', model: 'fast-1', timeoutMs: 8000, maxTokens: 2048 },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].timeoutMs, 8000, '兜底引擎的 timeoutMs 必须保留');
    assert.equal(out[0].maxTokens, 2048, '兜底引擎的 maxTokens 必须保留');
  });

  it('未配置时不注入，保持继承主配置（向后兼容旧配置）', () => {
    const out = normalizeFallbackEngines([
      { baseUrl: 'https://f1.example/v1', apiKey: 'k1', model: 'fast-1' },
    ]);
    assert.equal('timeoutMs' in out[0], false);
    assert.equal('maxTokens' in out[0], false);
  });

  it('归一化后兜底引擎能拿到自己的超时，而主引擎不受影响', () => {
    const merged = normalizeAiEngineConfig({
      ...CFG,
      fallbacks: [{ baseUrl: 'https://f1.example/v1', apiKey: 'k1', model: 'fast-1', timeoutMs: 8000 }],
    });
    const fb = normalizeFallbackEngines(merged.fallbacks)[0];
    const fbResolved = normalizeAiEngineConfig({ ...merged, ...fb });
    assert.equal(fbResolved.timeoutMs, 8000, '兜底引擎应使用自己的 8000ms');
    assert.equal(merged.timeoutMs, 25000, '主引擎应保持 25000ms');
  });

  it('适配器把每个引擎自己的配置交给 requestFn（不再全部套用主配置）', async () => {
    const seen = [];
    const { primary, fallbacks } = buildEngineAdapters(
      {
        ...CFG,
        fallbacks: [
          { baseUrl: 'https://f1.example/v1', apiKey: 'k1', model: 'fast-1', timeoutMs: 8000 },
          { baseUrl: 'https://f2.example/v1', apiKey: 'k2', model: 'fast-2' },
        ],
      },
      async (engineCfg) => {
        seen.push({ model: engineCfg.model, timeoutMs: engineCfg.timeoutMs });
        return { text: '{"summary":"x"}', provider: 'openai-compatible' };
      }
    );

    await primary.call({ systemPrompt: 's', userContent: 'u' });
    await fallbacks[0].call({ systemPrompt: 's', userContent: 'u' });
    await fallbacks[1].call({ systemPrompt: 's', userContent: 'u' });

    assert.deepEqual(seen, [
      { model: 'slow-reasoning-model', timeoutMs: 25000 },
      { model: 'fast-1', timeoutMs: 8000 },
      { model: 'fast-2', timeoutMs: 25000 }, // 未单独配置 → 继承主配置
    ]);
  });
});

describe('路由器配置指纹覆盖超时字段', () => {
  it('指纹包含 timeoutMs/maxTokens（否则改超时不生效）', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/services/aiAdviceLlm.mjs', import.meta.url), 'utf8');
    const fpBlock = src.slice(src.indexOf('const fingerprint = JSON.stringify({'), src.indexOf('if (!_router ||'));
    assert.match(fpBlock, /timeoutMs:\s*cfg\.timeoutMs/, '主引擎 timeoutMs 必须进指纹');
    assert.match(fpBlock, /maxTokens:\s*cfg\.maxTokens/, '主引擎 maxTokens 必须进指纹');
    assert.match(fpBlock, /f\.timeoutMs/, '兜底引擎 timeoutMs 必须进指纹');
  });
});
