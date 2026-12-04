// backend/test/adviceForecast.test.mjs
// 预测引擎（第 1 层价格预测 + 第 2 层竞对反应预测）
//
// 设计边界（2026-10-30 与用户确认）：
// - 第 1 层价格预测：数据齐备，用「本店日历价 > 周几规律 > 趋势 > 平移」的优先级
// - 第 2 层竞对反应预测：用 competitorProfiles.followRate 加权
// - 第 3 层需求/收益预测：缺订单数据，恒为 null，绝不编造
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildAdviceForecast } from '../src/services/adviceForecast.mjs';

const TODAY = '2026-10-30'; // 周五

describe('第1层：价格预测', () => {
  it('有本店日历价时优先采用日历价（自己系统的需求预期最可信）', () => {
    const out = buildAdviceForecast({
      todayPrice: 260,
      today: TODAY,
      horizonDays: 2,
      futurePrices: [{ date: '2026-10-31', minPrice: 298 }],
      selfHistory: [],
      dowProfile: [],
    });
    assert.equal(out.price.length, 2);
    const d1 = out.price[0];
    assert.equal(d1.date, '2026-10-31');
    assert.equal(d1.mid, 298);
    assert.equal(d1.source, 'calendar');
  });

  it('无日历价但有周几规律时，按 devPct 调整', () => {
    // 2026-10-31 是周六，dow=6，历史溢价 +15%
    const out = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      futurePrices: [],
      dowProfile: [{ dow: 6, label: '周六', avgPrice: 230, devPct: 15, samples: 5 }],
    });
    const d1 = out.price[0];
    assert.equal(d1.source, 'dow');
    assert.equal(d1.mid, 230); // 200 × 1.15
    assert.match(d1.basis, /周六/);
  });

  it('无日历价也无周几规律时，按市场趋势小幅外推', () => {
    const out = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      marketTrendPct: 10,
    });
    const d1 = out.price[0];
    assert.equal(d1.source, 'trend');
    assert.ok(d1.mid > 200, '上行趋势应高于今日价');
    assert.ok(d1.mid < 220, '趋势外推必须保守，不得按线性放大');
  });

  it('什么信号都没有时保持当前价，并标记 flat', () => {
    const out = buildAdviceForecast({ todayPrice: 200, today: TODAY, horizonDays: 2 });
    assert.equal(out.price[0].source, 'flat');
    assert.equal(out.price[0].mid, 200);
  });

  it('没有今日价时不产出价格预测（不猜）', () => {
    const out = buildAdviceForecast({ todayPrice: null, today: TODAY, horizonDays: 3 });
    assert.deepEqual(out.price, []);
  });

  it('预测区间随波动率放宽，且有上下限', () => {
    const low = buildAdviceForecast({ todayPrice: 200, today: TODAY, horizonDays: 1, volatility: 2 });
    const high = buildAdviceForecast({ todayPrice: 200, today: TODAY, horizonDays: 1, volatility: 30 });
    const lowBand = low.price[0].high - low.price[0].mid;
    const highBand = high.price[0].high - high.price[0].mid;
    assert.ok(highBand > lowBand, '波动率越高区间越宽');
    assert.ok(highBand <= 200 * 0.12 + 1, '区间上限受控，不超过 12%');
  });

  it('日历价来源的区间必须收紧（价格已公开，不确定性只来自后续调价）', () => {
    const out = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      volatility: 30, // 故意给大波动率
      futurePrices: [{ date: '2026-10-31', minPrice: 260 }],
    });
    const d1 = out.price[0];
    assert.equal(d1.source, 'calendar');
    const bandPct = ((d1.high - d1.mid) / d1.mid) * 100;
    assert.ok(bandPct <= 3.5, `日历价区间不得超过 3%（实际 ${bandPct.toFixed(1)}%）`);
  });
});

describe('第2层：竞对反应预测', () => {
  it('按跟价样本天数加权计算跟涨概率', () => {
    const out = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      direction: 'up',
      competitorProfiles: [
        { name: '如家', followRate: 80, isFollower: true, days: 20 },
        { name: '汉庭', followRate: 40, isFollower: false, days: 20 },
      ],
    });
    assert.ok(out.competitor);
    assert.equal(out.competitor.direction, 'up');
    assert.equal(out.competitor.followProbability, 0.6); // (80+40)/2
    assert.ok(out.competitor.followers.some((f) => f.name === '如家'), '跟风型对手应列出');
  });

  it('没有跟价样本时不产出反应预测', () => {
    const out = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      direction: 'up',
      competitorProfiles: [{ name: '如家', followRate: null, days: 20 }],
    });
    assert.equal(out.competitor, null);
  });

  it('方向为 hold 时不预测反应（无调价就无跟进）', () => {
    const out = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      direction: 'hold',
      competitorProfiles: [{ name: '如家', followRate: 80, days: 20 }],
    });
    assert.equal(out.competitor, null);
  });
});

describe('第3层：需求与收益预测（数据未接入，必须诚实为空）', () => {
  it('demand 恒为 null，且明确列出数据缺口', () => {
    const out = buildAdviceForecast({ todayPrice: 200, today: TODAY, horizonDays: 2 });
    assert.equal(out.demand, null, '无订单数据时绝不编造需求预测');
    assert.ok(out.dataGaps.includes('无订单进度'), '应声明缺订单进度');
    assert.ok(out.dataGaps.includes('无成交价'), '应声明缺成交价');
  });
});

describe('置信度', () => {
  it('数据越丰富置信度越高', () => {
    const poor = buildAdviceForecast({ todayPrice: 200, today: TODAY, horizonDays: 1 });
    const rich = buildAdviceForecast({
      todayPrice: 200,
      today: TODAY,
      horizonDays: 1,
      futurePrices: [{ date: '2026-10-31', minPrice: 260 }],
      dowProfile: [{ dow: 6, label: '周六', avgPrice: 230, devPct: 15, samples: 6 }],
      competitorProfiles: [{ name: '如家', followRate: 80, days: 20 }],
      selfHistory: Array.from({ length: 20 }, (_, i) => ({
        date: `2026-10-${String(i + 1).padStart(2, '0')}`,
        minPrice: 190 + i,
      })),
      direction: 'up',
    });
    assert.ok(rich.confidence > poor.confidence, `${rich.confidence} 应 > ${poor.confidence}`);
    assert.ok(rich.confidence <= 0.9, '置信度上限 0.9，不能宣称全知');
  });
});
