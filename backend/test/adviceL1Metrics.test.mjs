// backend/test/adviceL1Metrics.test.mjs
// TDD：L1 指标体系补齐（竞对价格带分位数 / 竞对斜率 / 未来曲线斜率）+ 库存占位值修正
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('L1 指标体系：竞对价格带与趋势斜率', () => {
  it('输出竞对价格带分位数 P25/P50/P75 与我的落位', async () => {
    const { buildAdviceSignalsBundle } = await import('../src/services/adviceCore.mjs');
    const bundle = buildAdviceSignalsBundle({
      records: [{ date: '2026-10-31', minPrice: 236, nearby: [] }],
      nearby: [
        { name: 'A', minPrice: 200 },
        { name: 'B', minPrice: 240 },
        { name: 'C', minPrice: 280 },
        { name: 'D', minPrice: 320 },
      ],
      rooms: [{ name: '大床房', minPrice: 236 }],
      futurePrices: [],
    });

    assert.ok(bundle.competitorPriceBands, '必须输出 competitorPriceBands');
    assert.equal(bundle.competitorPriceBands.count, 4);
    assert.equal(bundle.competitorPriceBands.min, 200);
    assert.equal(bundle.competitorPriceBands.max, 320);
    // P25/P50/P75 应在 min~max 之间且单调
    const { p25, p50, p75 } = bundle.competitorPriceBands;
    assert.ok(p25 >= 200 && p25 <= p50, 'P25 应介于 min 与 P50');
    assert.ok(p50 >= p25 && p50 <= p75, 'P50 应介于 P25 与 P75');
    assert.ok(p75 >= p50 && p75 <= 320, 'P75 应介于 P50 与 max');
    // 我店 236 落在 P25~P50 区间
    assert.ok(['above_p75', 'p50_p75', 'p25_p50', 'below_p25'].includes(bundle.myBandPosition));
    assert.equal(bundle.myBandPosition, 'p25_p50');
  });

  it('输出竞对价格 7 天斜率（元/天）与方向判定', async () => {
    const { buildAdviceSignalsBundle } = await import('../src/services/adviceCore.mjs');
    // 竞对均价逐日上涨：250 → 260 → 270，斜率应 > 0
    const history = [
      { date: '2026-10-27', minPrice: 240, nearby: [{ name: 'A', minPrice: 250 }] },
      { date: '2026-10-28', minPrice: 240, nearby: [{ name: 'A', minPrice: 260 }] },
      { date: '2026-10-29', minPrice: 240, nearby: [{ name: 'A', minPrice: 270 }] },
    ];
    const bundle = buildAdviceSignalsBundle({
      records: history,
      history,
      nearby: [{ name: 'A', minPrice: 270 }],
      rooms: [],
      futurePrices: [],
    });
    assert.ok(bundle.competitorTrendSlope != null, '必须输出 competitorTrendSlope');
    assert.ok(bundle.competitorTrendSlope > 0, `竞对上涨斜率应为正，实际 ${bundle.competitorTrendSlope}`);
    assert.equal(bundle.competitorTrendDirection, 'rising');
  });

  it('输出未来挂价曲线斜率（判断远期是上翘还是下探）', async () => {
    const { buildAdviceSignalsBundle } = await import('../src/services/adviceCore.mjs');
    const futurePrices = [
      { date: '2026-11-01', minPrice: 230 },
      { date: '2026-11-02', minPrice: 240 },
      { date: '2026-11-03', minPrice: 250 },
      { date: '2026-11-04', minPrice: 260 },
    ];
    const bundle = buildAdviceSignalsBundle({
      records: [{ date: '2026-10-31', minPrice: 236 }],
      rooms: [],
      nearby: [],
      futurePrices,
    });
    assert.ok(bundle.futurePriceSlope != null, '必须输出 futurePriceSlope');
    assert.ok(bundle.futurePriceSlope > 0, '未来挂价上翘时斜率为正');
    assert.equal(bundle.futurePriceDirection, 'upward');
  });

  it('竞对不足 3 家时不编造分位数（返回 null 而非假数字）', async () => {
    const { buildAdviceSignalsBundle } = await import('../src/services/adviceCore.mjs');
    const bundle = buildAdviceSignalsBundle({
      records: [{ date: '2026-10-31', minPrice: 236 }],
      nearby: [{ name: 'A', minPrice: 250 }],
      rooms: [],
      futurePrices: [],
    });
    assert.equal(bundle.competitorPriceBands, null, '仅 1 家竞对时样本不足，不得编造 P25/P75');
    assert.equal(bundle.myBandPosition, null);
  });
});

describe('库存占位值修正', () => {
  it('平台占位值 9999 不得判为「充足」，应判为「未知」', async () => {
    const mod = await import('../src/services/scrapeService.mjs');
    assert.equal(typeof mod.calcStatus, 'function', 'calcStatus 需导出以便测试与复用');
    assert.equal(mod.calcStatus(9999), '未知', '9999 是 OTA 占位值，不代表真实余量');
    assert.equal(mod.calcStatus(99990), '未知');
    assert.equal(mod.calcStatus(0), '售罄');
    assert.equal(mod.calcStatus(1), '紧张');
    assert.equal(mod.calcStatus(4), '偏少');
    assert.equal(mod.calcStatus(80), '充足', '真实余量 80 间应判充足');
    assert.equal(mod.calcStatus(null), '未知');
  });
});
