// backend/test/adviceDeadline.test.mjs
// TDD：AI 建议总时限（deadline）韧性加固
//
// 背景（2026-10-31 实测）：主引擎换成重推理模型后，每次调用都是
// 主引擎 25s 超时（reasoning 吃光 max_tokens，正文为空）→ fallback1 → fallback2，
// 用户「实时分析」最坏等待 73 秒。逐引擎超时无法约束「总和」，
// 需要一个整体截止时间：到点就返回规则版，不让用户无限等。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('AI 建议总时限', () => {
  it('正常返回时不受影响', async () => {
    const { withDeadline } = await import('../src/services/aiAdviceLlm.mjs');
    const r = await withDeadline(Promise.resolve('ok'), 1000);
    assert.equal(r, 'ok');
  });

  it('超时抛 deadline_exceeded，且错误可识别', async () => {
    const { withDeadline } = await import('../src/services/aiAdviceLlm.mjs');
    const slow = new Promise((resolve) => setTimeout(() => resolve('late'), 500));
    await assert.rejects(
      () => withDeadline(slow, 50),
      (err) => {
        assert.equal(err.message, 'deadline_exceeded');
        assert.equal(err.code, 'DEADLINE_EXCEEDED');
        return true;
      }
    );
  });

  it('ms 非正数时不做限制（防御性：配置缺失不应误杀）', async () => {
    const { withDeadline } = await import('../src/services/aiAdviceLlm.mjs');
    assert.equal(await withDeadline(Promise.resolve('ok'), 0), 'ok');
    assert.equal(await withDeadline(Promise.resolve('ok'), null), 'ok');
  });

  it('推理模型耗尽 token 预算（正文为空 + finish_reason=length）时给出可识别错误', async () => {
    const { assertEngineProducedContent } = await import('../src/services/aiAdviceLlm.mjs');
    assert.throws(
      () => assertEngineProducedContent({ text: '', finishReason: 'length' }),
      (err) => {
        assert.equal(err.code, 'REASONING_BUDGET_EXHAUSTED');
        return true;
      }
    );
    // 有正文时不抛
    assert.doesNotThrow(() => assertEngineProducedContent({ text: '{"summary":"x"}', finishReason: 'stop' }));
  });
});
