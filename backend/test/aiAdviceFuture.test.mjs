// AI 建议第二轮优化：支持未来价格感知（futurePrices）与周末溢价/平旺季策略
// 第三轮补充：信号与文案一致性——「卖得快」不等于「剩得少」
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildAiAdvice } from '../src/services/scrapeService.mjs';

describe('buildAiAdvice 第二轮：未来价格与收益策略增强', () => {
  const records = [
    { minPrice: 200, soldOutRate: 30, date: '2026-10-11' },
    { minPrice: 210, soldOutRate: 35, date: '2026-10-12' },
    { minPrice: 200, soldOutRate: 40, date: '2026-10-13' },
  ];

  it('传入 futurePrices 时，basis 中包含 future 信号（如周末溢价、未来走势）', () => {
    const futurePrices = [
      { date: '2026-10-18', avgPrice: 200, rooms: [{ minPrice: 200 }] },
      { date: '2026-10-23', avgPrice: 320, rooms: [{ minPrice: 320 }] }, // 周五
      { date: '2026-10-24', avgPrice: 350, rooms: [{ minPrice: 350 }] }, // 周六
    ];
    const advice = buildAiAdvice(records, {
      rooms: [{ name: '大床房', minPrice: 200, stock: 5 }],
      nearby: [{ minPrice: 200 }],
      futurePrices,
    });

    assert.ok(advice.basis.weekendPremium != null, '应当计算出周末溢价率');
    assert.ok(advice.futureSignals, '应当输出 futureSignals 结构');
  });

  it('未来周末溢价明显时（>=20%），建议动作提醒针对周末控价', () => {
    const futurePrices = [
      { date: '2026-10-20', avgPrice: 200 }, // 周二
      { date: '2026-10-21', avgPrice: 200 }, // 周三
      { date: '2026-10-24', avgPrice: 300 }, // 周六 (溢价 50%)
    ];
    const advice = buildAiAdvice(records, {
      rooms: [{ name: '大床房', minPrice: 200, stock: 5 }],
      nearby: [{ minPrice: 200 }],
      futurePrices,
    });

    assert.ok(
      advice.action.includes('周末') || advice.trend.includes('周末'),
      `文案应当包含周末收益策略引导: action=${advice.action}, trend=${advice.trend}`,
    );
  });
});

describe('buildAiAdvice 信号与文案一致性（卖得快 ≠ 剩得少）', () => {
  // 场景A：卖得快（soldOutAvg 高）但房量还充足（tightRate 低）
  // 2026-10-18 库存降级后：单独的库存/售畢信号不再触发控库存分支，
  // 只有「剩得少 + 卖得快」同时成立才触发（防假库存误导）
  it('soldOutAvg 高 + tightRate 低时，不再走控库存分支，action 不说「剩得不多」', () => {
    const records = [
      { minPrice: 250, soldOutRate: 60, date: '2026-10-11' },
      { minPrice: 255, soldOutRate: 62, date: '2026-10-12' },
      { minPrice: 250, soldOutRate: 58, date: '2026-10-13' },
    ];
    const advice = buildAiAdvice(records, {
      rooms: [
        { name: '大床房', minPrice: 250, stock: 8 },
        { name: '双床房', minPrice: 260, stock: 10 },
        { name: '套房', minPrice: 400, stock: 6 },
      ],
      nearby: [],
    });

    assert.ok(advice.basis.tightRate < 50, '前置：房量确实充足');
    assert.ok(advice.basis.soldOutAvg >= 50, '前置：确实卖得快');
    assert.doesNotMatch(
      advice.action,
      /剩得不多|只剩一两间/,
      `卖得快但房量充足，action 不应说「剩得不多」: ${advice.action}`,
    );
    // 库存降级：不再触发控库存分支，reasonSignals 不含纯库存信号
    assert.ok(
      !advice.actionData.reasonSignals.includes('tightRate'),
      'tightRate 未触发不应记入 reasonSignals: ' + JSON.stringify(advice.actionData.reasonSignals),
    );
  });

  // 场景B：剩得少且卖得快同时成立 → 才触发控库存（库存信号降级后的新语义）
  it('tightRate 高 + soldOutAvg 高同时成立 → 触发控库存，两个信号都记', () => {
    const records = [
      { minPrice: 250, soldOutRate: 55, date: '2026-10-11' },
      { minPrice: 255, soldOutRate: 60, date: '2026-10-12' },
      { minPrice: 250, soldOutRate: 58, date: '2026-10-13' },
    ];
    const advice = buildAiAdvice(records, {
      rooms: [
        { name: '大床房', minPrice: 250, stock: 1 },
        { name: '双床房', minPrice: 260, stock: 0 },
        { name: '套房', minPrice: 400, stock: 2 },
      ],
      nearby: [],
    });

    assert.ok(advice.basis.tightRate >= 50, '前置：房型确实剩得少');
    assert.ok(advice.basis.soldOutAvg >= 50, '前置：确实卖得快');
    assert.ok(
      advice.actionData.reasonSignals.includes('tightRate'),
      'tightRate+soldOutAvg 双触发时控库存分支应记 tightRate',
    );
    assert.match(advice.action, /剩得不多|顶着卖/);
  });
});
