// backend/test/adviceStepsNormalize.test.mjs
// TDD：执行清单规范化（去重房型 + 限制条数）
// 背景：2026-10-31 实测 v6 输出 steps 出现同一房型重复、且 6 条超额（提示词要求 1~3 条），
// 机器人渲染会出现重复行，用户看着像系统出错。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('执行清单 steps 规范化', () => {
  it('按房型去重，保留首次出现的条目', async () => {
    const { normalizeSteps } = await import('../src/services/aiAdviceLlm.mjs');
    const out = normalizeSteps([
      { room: '大床房', action: 'up', targetPrice: 243 },
      { room: '双床房', action: 'up', targetPrice: 264 },
      { room: '大床房', action: 'up', targetPrice: 999 },
    ]);
    assert.equal(out.length, 2);
    assert.deepEqual(out.map(s => s.room), ['大床房', '双床房']);
    assert.equal(out[0].targetPrice, 243, '重复项应保留首次出现的，不得被后来的覆盖');
  });

  it('超过上限时截断（默认 3 条）', async () => {
    const { normalizeSteps } = await import('../src/services/aiAdviceLlm.mjs');
    const out = normalizeSteps([
      { room: 'A' }, { room: 'B' }, { room: 'C' }, { room: 'D' }, { room: 'E' },
    ]);
    assert.equal(out.length, 3);
  });

  it('剔除空房型 / 非数组输入', async () => {
    const { normalizeSteps } = await import('../src/services/aiAdviceLlm.mjs');
    assert.deepEqual(normalizeSteps([{ room: '' }, { room: '  ' }, { action: 'up' }]), []);
    assert.deepEqual(normalizeSteps(null), []);
    assert.deepEqual(normalizeSteps('not-array'), []);
  });
});
