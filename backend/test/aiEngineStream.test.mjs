// backend/test/aiEngineStream.test.mjs
// TDD：AI 引擎流式请求支持（克服中转站对非流式长请求的代理超时）
//
// 背景（2026-10-31 实测）：8080 中转站对非流式请求有硬性代理超时——
// 真实 v6 提示词非流式 270s 全部被掐断；同款请求改流式能持续收到数据不中断。
// 慢是中转站排队问题，流式是绕过它的唯一手段。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSseAdviceAccumulator } from '../src/services/aiAdviceLlm.mjs';
import { normalizeAiEngineConfig } from '../src/services/aiEngineConfig.mjs';

describe('SSE 流式累积器', () => {
  it('跨 chunk 累积 delta.content，捕获 finish_reason', () => {
    const acc = createSseAdviceAccumulator();
    acc.push('data: {"choices":[{"delta":{"content":"{\\"summary\\""}}]}\n\n');
    // 故意把一行 SSE 从中间切断，验证跨 chunk 缓冲
    acc.push('data: {"choices":[{"del');
    acc.push('ta":{"content":",\\"trend\\""}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    const r = acc.result();
    assert.equal(r.text, '{"summary","trend"');
    assert.equal(r.finishReason, 'stop');
  });

  it('忽略 [DONE]、空行、注释行与不完整 JSON', () => {
    const acc = createSseAdviceAccumulator();
    acc.push(': keep-alive\n\n');
    acc.push('data: [DONE]\n\n');
    acc.push('data: {broken json\n\n');
    acc.push('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
    assert.equal(acc.result().text, 'ok');
  });

  it('网关返回错误对象时不崩，可被上层识别', () => {
    const acc = createSseAdviceAccumulator();
    assert.doesNotThrow(() => acc.push('data: {"error":{"message":"rate limited"}}\n\n'));
    acc.push('data: {"choices":[{"delta":{"content":"x"}}]}\n\n');
    assert.equal(acc.result().text, 'x');
  });
});

describe('引擎配置支持 stream', () => {
  it('normalizeAiEngineConfig 识别 stream 开关（默认关闭）', () => {
    assert.equal(normalizeAiEngineConfig({ stream: true }).stream, true);
    assert.equal(normalizeAiEngineConfig({}).stream, false);
    assert.equal(normalizeAiEngineConfig({ stream: false }).stream, false);
  });

  it('兜底引擎继承 stream 开关（同一中转站行为一致）', () => {
    const merged = normalizeAiEngineConfig({
      stream: true,
      baseUrl: 'https://p.example/v1', apiKey: 'k', model: 'm',
      fallbacks: [{ baseUrl: 'https://f.example/v1', apiKey: 'k2', model: 'f1' }],
    });
    const fb = normalizeAiEngineConfig({ ...merged, ...merged.fallbacks[0] });
    assert.equal(fb.stream, true, '兜底应继承主配置的 stream');
  });
});
