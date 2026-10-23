// 晨报综合 AI（2026-10-19）：把「今天优先看哪家」从规则排序升级为跨店推理。
// 输入：各店今日建议方向/关键信号/价位；输出：一段总览 + 最该动的店。
// 失败一律静默回退（晨报不能因为 LLM 挂了就发不出去）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildDigestOverview } from '../src/services/digestAdvisor.mjs';

const HOTELS = [
  {
    hotelId: 'WYN1', hotelName: '维也纳国际', price: 197, soldOutRate: 0,
    direction: 'hold_or_up', action: '周一到周四保持 197 不动', summary: '价格在近一月最低档',
    reasonSignals: ['selfLow', 'dowPeak'],
  },
  {
    hotelId: 'QJ1', hotelName: '全季高新', price: 254, soldOutRate: 33,
    direction: 'up', action: '小步上调到 ¥262 左右', summary: '对手在涨价，你在低位',
    reasonSignals: ['selfLow', 'marketWarming'],
  },
];

describe('晨报综合建议', () => {
  it('LLM 成功时返回总览，并采用其推荐的优先店', async () => {
    const callLlm = async () => ({
      ok: true,
      text: JSON.stringify({
        overview: '今天先动全季：它在近一月低位而对手在集体涨价，提价窗口最明确。维也纳价格已在地板，今天稳住即可。',
        priorityHotelName: '全季高新',
        reason: '对手涨价+自身低位，提价窗口明确',
      }),
    });
    const r = await buildDigestOverview(HOTELS, { callLlm });
    assert.equal(r.used, true);
    assert.match(r.overview, /全季/);
    assert.equal(r.priorityHotelName, '全季高新');
  });

  it('LLM 失败时静默回退规则版（晨报不能因此发不出）', async () => {
    const r = await buildDigestOverview(HOTELS, {
      callLlm: async () => { throw new Error('engine down'); },
    });
    assert.equal(r.used, false);
    // 规则回退：优先店 = 第一个有明确调价方向的店
    assert.equal(r.priorityHotelName, '全季高新');
    assert.ok(r.overview.length > 0);
  });

  it('LLM 返回非法 JSON 也回退', async () => {
    const r = await buildDigestOverview(HOTELS, { callLlm: async () => ({ ok: true, text: 'not json' }) });
    assert.equal(r.used, false);
    assert.equal(r.priorityHotelName, '全季高新');
  });

  it('LLM 编造数字被护栏拦截 → 回退规则版', async () => {
    const r = await buildDigestOverview(HOTELS, {
      callLlm: async () => ({
        ok: true,
        text: JSON.stringify({
          overview: '今天先动全季，建议直接挂 ¥8888，肯定能卖爆。',
          priorityHotelName: '全季高新',
          reason: '价格太低',
        }),
      }),
    });
    assert.equal(r.used, false, '编造数字应被拦');
    assert.ok(!r.overview.includes('8888'));
  });

  it('无店有明确方向时，优先店为空且总览说明都在维持', async () => {
    const flat = HOTELS.map(h => ({ ...h, direction: 'hold', reasonSignals: [] }));
    const r = await buildDigestOverview(flat, { callLlm: async () => { throw new Error('x'); } });
    assert.equal(r.priorityHotelName, '');
    assert.match(r.overview, /维持|稳住/);
  });

  it('空输入不崩', async () => {
    const r = await buildDigestOverview([], { callLlm: async () => { throw new Error('x'); } });
    assert.equal(r.used, false);
    assert.equal(r.priorityHotelName, '');
  });
});
