import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// v2 M3：预警与决策信号按新主逻辑重构（竞对房型数据已随主采落库）

describe('v2 M3 alert and compare signal contracts', () => {
  test('AlertRule model exposes compare metrics', () => {
    const src = read('../src/models/AlertRule.mjs');
    assert.ok(src.includes('competitor_price_below_mine'), '缺少竞对价格低于我 metric');
    assert.ok(src.includes('competitor_soldout_chance'), '缺少竞对高售罄机会 metric');
  });

  test('alert type map covers compare metrics', async () => {
    const mod = await import('../src/services/alertService.mjs');
    assert.equal(mod.resolveAlertType('competitor_price_below_mine'), 'competitor_price');
    assert.equal(mod.resolveAlertType('competitor_soldout_chance'), 'competitor_opportunity');
  });

  test('baseline rules include compare metrics', () => {
    const src = read('../src/services/alertRuleDefaults.mjs');
    assert.ok(src.includes('competitor_price_below_mine'), '默认规则缺竞对价格');
    assert.ok(src.includes('competitor_soldout_chance'), '默认规则缺竞对机会');
  });

  test('buildCompareAlertSignals matches rooms and computes gap signals', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const myLatest = {
      hotelName: '我的酒店',
      minPrice: 309,
      rooms: [
        { name: '高级大床房', minPrice: 309 },
        { name: '商务大床房', minPrice: 350 },
      ],
    };
    const compRecords = [
      {
        hotelId: 'compA', hotelName: '竞对A', minPrice: 289, soldOutRate: 20,
        rooms: [{ name: '高级大床房', minPrice: 289 }],
      },
      {
        hotelId: 'compB', hotelName: '竞对B', minPrice: 330, soldOutRate: 85,
        rooms: [{ name: '豪华大床房', minPrice: 330 }],
      },
    ];
    const signals = mod.buildCompareAlertSignals(myLatest, compRecords);
    assert.ok(Array.isArray(signals));
    assert.equal(signals.length, 2, '每家竞对出一条信号');

    const a = signals.find((s) => s.competitorHotelId === 'compA');
    assert.equal(a.roomName, '高级大床房', '房型精确匹配');
    assert.equal(a.myPrice, 309);
    assert.equal(a.compPrice, 289);
    // 价差百分比仍用于展示；告警触发另按绝对金额计算。
    assert.equal(a.gapPct, -6.5, '价差百分比仅作为展示数据');
    assert.equal(Math.round((a.myPrice - a.compPrice) * 10) / 10, 20, '触发口径为金额差 ¥20');
    assert.equal(a.soldOutRate, 20);

    const b = signals.find((s) => s.competitorHotelId === 'compB');
    // 房型不同名 → 兜底取对方最低价房型，我方回落最低价房型
    assert.equal(b.roomName, '豪华大床房');
    assert.equal(b.myPrice, 309, '房型不同名时我方回落最低价房型');
    assert.equal(b.compPrice, 330);
  });

  test('buildCompareAlertSignals returns empty without competitors or rooms', async () => {
    const mod = await import('../src/services/compareService.mjs');
    assert.deepEqual(mod.buildCompareAlertSignals({ minPrice: 300, rooms: [] }, []), []);
    assert.deepEqual(mod.buildCompareAlertSignals({ minPrice: 300 }, [{ hotelId: 'x', rooms: [] }]), []);
  });

  test('buildCompetitorAlertSignals detects amount changes and inventory release', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const signals = mod.buildCompetitorAlertSignals(
      [{ name: '竞对A', minPrice: 290 }, { name: '竞对B', minPrice: 330 }],
      [{ name: '竞对A', minPrice: 300 }, { name: '竞对B', minPrice: 300 }],
      [{ name: '竞对A', soldOutRate: 20 }, { name: '竞对B', soldOutRate: 40 }],
      [{ name: '竞对A', soldOutRate: 85 }, { name: '竞对B', soldOutRate: 75 }],
    );
    assert.deepEqual(signals.map(({ name, priceDiff, stockReleased }) => ({ name, priceDiff, stockReleased })), [
      { name: '竞对A', priceDiff: -10, stockReleased: true },
      { name: '竞对B', priceDiff: 30, stockReleased: true },
    ]);
  });

  test('missing competitor stock rates do not create a false release signal', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const signals = mod.buildCompetitorAlertSignals(
      [{ name: '竞对A', minPrice: 290 }],
      [{ name: '竞对A', minPrice: 300 }],
      [{ name: '竞对A', soldOutRate: null }],
      [{ name: '竞对A', soldOutRate: 80 }],
    );
    assert.equal(signals[0].stockReleased, false);
    assert.equal(signals[0].soldOutRate, null);
  });

  test('digest notification mode is absent from editor, API, and schema', () => {
    const model = read('../src/models/AlertRule.mjs');
    const route = read('../src/routes/alerts.mjs');
    const editor = read('../../admin/src/views/Alerts.vue');
    assert.ok(!model.includes("enum: ['immediate', 'digest', 'silent']"));
    assert.ok(!route.includes("['immediate', 'digest', 'silent']"));
    assert.ok(!editor.includes('value="digest"'));
  });

  test('competitor defaults replace hotel inventory rules with actionable market signals', () => {
    const src = read('../src/services/alertRuleDefaults.mjs');
    assert.ok(src.includes('competitor_price_increase'));
    assert.ok(src.includes('competitor_price_decrease'));
    assert.ok(src.includes('competitor_stock_release'));
    assert.ok(!src.includes("metric: 'low_stock_count'"));
    assert.ok(src.includes("threshold: 10"), '竞对涨跌阈值应从 ¥10 起步');
    assert.ok(src.includes("threshold: 30"), '竞对便宜阈值应为 ¥30');
    assert.ok(!src.includes("notifyMode: 'digest'"));
  });

  test('extractSignalsFromCompare detects collective drop and opportunities', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    const compareData = {
      matrix: [
        { hotelId: 'compA', hotelName: '竞对A', minPrice: 260, isMine: false, gap: { abs: -40, pct: -13 } },
        { hotelId: 'compB', hotelName: '竞对B', minPrice: 270, isMine: false, gap: { abs: -30, pct: -10 } },
        { hotelId: '', hotelName: '我的酒店', minPrice: 300, isMine: true, gap: null },
      ],
      competitorRooms: {
        compA: [{ name: '大床房', minPrice: 260 }],
        compB: [{ name: '大床房', minPrice: 270 }],
      },
      competitorSeries: {
        compA: [{ date: '2026-09-24', price: 290 }, { date: '2026-09-25', price: 260 }],
        compB: [{ date: '2026-09-24', price: 300 }, { date: '2026-09-25', price: 270 }],
      },
    };
    const signals = mod.extractSignalsFromCompare(compareData);
    assert.ok(signals, '必须返回信号对象');
    assert.equal(signals.collectiveDropCount, 2, '两家同向降价');
    assert.equal(signals.undercutCount, 2, '两家比我便宜');
    assert.ok(signals.collectiveDropPct <= -5, '集体降幅应达显著阈值');
  });

  test('extractSignalsFromCompare handles empty input', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    const signals = mod.extractSignalsFromCompare({});
    assert.equal(signals.collectiveDropCount, 0);
    assert.equal(signals.undercutCount, 0);
  });

  test('checkCompareAlerts runs after competitor persistence and allows free plan', () => {
    const scrapeSrc = read('../src/services/scrapeService.mjs');
    assert.ok(scrapeSrc.includes('checkCompareAlerts'), '竞对落库后应调用 checkCompareAlerts');
    const alertSrc = read('../src/services/alertService.mjs');
    assert.ok(alertSrc.includes('export async function checkCompareAlerts'), '缺少 checkCompareAlerts 导出');
    // D2：对比类预警对 free 放行——不能整段按 plan 排除
    const m = /export async function checkCompareAlerts\([\s\S]*?\n\}/.exec(alertSrc);
    assert.ok(m, 'checkCompareAlerts 实体存在');
    assert.ok(!/\buser\.plan === 'free'/.test(m[0]), '对比预警不得按 free 整段排除');
    assert.ok(alertSrc.includes('historyByName'), '涨跌告警需查询竞对历史价格');
    assert.ok(alertSrc.includes('近7天价格区间'), '涨跌告警详情需包含近7天区间判断');
    assert.ok(alertSrc.includes('上周同日'), '涨跌告警详情需包含上周同日价格');
    assert.ok(alertSrc.includes('这么做：'), '告警详情需追加行动建议');
  });

  test('DecisionHub exposes compare trigger options', () => {
    const src = read('../../frontend-h5/src/pages/DecisionHub.vue');
    assert.ok(src.includes('competitor_price_below_mine'), '缺少竞对价格触发项');
    assert.ok(src.includes('competitor_soldout_chance'), '缺少竞对机会触发项');
  });
});
