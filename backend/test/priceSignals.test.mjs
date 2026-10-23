// 纯价格信号体系（2026-10-18 用户拍板：库存可能是假的，价格是真的）
//
// 依据真实数据做预测与收益分析：
//   自身价格历史（分位数/趋势）+ 竞争圈价格（排名/温度/集体行为）+ 远期价格曲线（需求预期）
//   库存类信号（tightRate/soldOutAvg）降级为参考（OTA 库存可能不准）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { extractPriceSignals } from '../src/services/adviceCore.mjs';

// 近 30 天自身价格序列（每天最后一次采集价）
const self30d = Array.from({ length: 30 }, (_, i) => {
  const day = new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10);
  // 前段 230-250 区间，后段抬到 280（近期涨价）
  const price = i < 22 ? 230 + (i % 5) * 5 : 280;
  return { date: day, minPrice: price };
});

const competitorToday = [
  { name: '全季', minPrice: 260 },
  { name: '星程', minPrice: 240 },
  { name: '汉庭', minPrice: 250 },
];

// 竞对逐日均价序列：近 7 天从 235 涨到 250（市场升温）
const competitorSeries = Array.from({ length: 7 }, (_, i) => {
  const day = new Date(Date.now() - (6 - i) * 86400000).toISOString().slice(0, 10);
  return { date: day, avgPrice: 235 + i * 2.5 };
});

const futurePrices = [
  { date: '2026-10-19', minPrice: 280 }, // 周一
  { date: '2026-10-20', minPrice: 280 },
  { date: '2026-10-21', minPrice: 280 },
  { date: '2026-10-22', minPrice: 280 },
  { date: '2026-10-23', minPrice: 320 }, // 周五
  { date: '2026-10-24', minPrice: 350 }, // 周六
  { date: '2026-10-25', minPrice: 290 }, // 周日
];

describe('extractPriceSignals 自身价格位置', () => {
  it('今日价在 30 天分布中的分位数（近期涨价 → 高位）', () => {
    const s = extractPriceSignals({
      todayPrice: 280,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices,
    });
    assert.ok(s.selfPercentile > 70, '今日 280 处于 230-250 历史分布高位，分位数应 >70，实际 ' + s.selfPercentile);
    assert.equal(s.selfPricePosition, 'high');
  });

  it('今日价处于历史低位 → low', () => {
    const s = extractPriceSignals({
      todayPrice: 220,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices,
    });
    assert.ok(s.selfPercentile < 20, '实际 ' + s.selfPercentile);
    assert.equal(s.selfPricePosition, 'low');
  });
});

describe('extractPriceSignals 竞争位置', () => {
  it('圈内排名：3 家对手 240/250/260，我 280 → 第 1 贵（rank=1，最贵）', () => {
    const s = extractPriceSignals({
      todayPrice: 280,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices,
    });
    assert.equal(s.competitorRank, 1, '280 最贵应排第 1');
    assert.equal(s.competitorCount, 3);
    assert.equal(s.gapVsCompetitorAvg, 30, '对手均价 250，差 30（280-250=30）');
  });

  it('比所有对手都便宜 → rank=4（最便宜），被超车数 0', () => {
    const s = extractPriceSignals({
      todayPrice: 230,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices,
    });
    assert.equal(s.competitorRank, 4);
    assert.equal(s.undercutCount, 0, '没人比我便宜');
  });
});

describe('extractPriceSignals 市场温度（竞对曲线）', () => {
  it('竞对均价 7 天上行 → 市场升温', () => {
    const s = extractPriceSignals({
      todayPrice: 280,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices,
    });
    // 竞对序列 235→250，今日对手均价 250
    assert.ok(s.marketTrendPct > 0, '竞对上行趋势应为正，实际 ' + s.marketTrendPct);
    assert.equal(s.marketTemp, 'warming');
  });

  it('竞对均价下行 → 市场降温', () => {
    const falling = competitorSeries.map((d, i) => ({ ...d, avgPrice: 250 - i * 2 }));
    const s = extractPriceSignals({
      todayPrice: 280,
      selfHistory: self30d,
      competitors: competitorToday.map(c => ({ ...c, minPrice: 238 })),
      competitorSeries: falling,
      futurePrices,
    });
    assert.ok(s.marketTrendPct < 0, '实际 ' + s.marketTrendPct);
    assert.equal(s.marketTemp, 'cooling');
  });
});

describe('extractPriceSignals 远期曲线（需求预期）', () => {
  it('周五周六挂价明显高于平日 → 周末需求预期旺', () => {
    const s = extractPriceSignals({
      todayPrice: 280,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices,
    });
    assert.ok(s.weekendPremium > 10, '周五 320/周六 350 vs 平日 280，溢价应 >10%，实际 ' + s.weekendPremium);
    assert.equal(s.peakDay, '2026-10-24', '曲线峰值日应为周六');
    assert.ok(s.peakDayPrice === 350);
  });

  it('曲线整体低于今日价 → 未来预期走弱', () => {
    const weakFuture = futurePrices.map(f => ({ ...f, minPrice: 250 }));
    const s = extractPriceSignals({
      todayPrice: 280,
      selfHistory: self30d,
      competitors: competitorToday,
      competitorSeries,
      futurePrices: weakFuture,
    });
    assert.ok(s.futureLevelPct < 0, '未来曲线 250 vs 今日 280，水位应 -10%');
  });
});

describe('extractPriceSignals 空数据容错', () => {
  it('无竞对无远期 → 输出可用子集，不抛错', () => {
    const s = extractPriceSignals({ todayPrice: 280, selfHistory: self30d, competitors: [], competitorSeries: [], futurePrices: [] });
    assert.ok(s.selfPercentile != null);
    assert.equal(s.competitorCount, 0);
    assert.equal(s.weekendPremium, null);
  });
});
