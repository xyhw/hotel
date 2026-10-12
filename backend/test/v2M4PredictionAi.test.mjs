import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// v2 M4：预测+AI（溢价模式/价差走势/库存对比/竞对动态解读），决策记录见
// docs/superpowers/specs/2026-09-26-v2-m4-prediction-ai.md

describe('v2 M4 weekend premium pure function', () => {
  test('buildWeekendPremium aggregates daily and computes premium with strict threshold', async () => {
    const mod = await import('../src/services/compareService.mjs');
    // 构造 8 个周末日 + 16 个平日日（断档日不出现即不计入）
    const daily = [];
    // 2026-08-01 是周六；手动铺 8 个周六/周日 + 16 个平日
    const weekendDates = ['2026-08-01', '2026-08-02', '2026-08-08', '2026-08-09', '2026-08-15', '2026-08-16', '2026-08-22', '2026-08-23'];
    const weekdayDates = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14', '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-24'];
    for (const d of weekdayDates) daily.push({ date: d, avgPrice: 100 });
    for (const d of weekendDates) daily.push({ date: d, avgPrice: 120 });
    const out = mod.buildWeekendPremium(daily, { weekendMinSamples: 8, weekdayMinSamples: 16 });
    assert.equal(out.weekendSamples, 8);
    assert.equal(out.weekdaySamples, 16);
    assert.equal(out.sufficient, true, '8 周末 + 16 平日应满足严格门槛');
    // premium = (120-100)/100 = 20%
    assert.equal(out.premiumPct, 20);
  });

  test('buildWeekendPremium below threshold is insufficient', async () => {
    const mod = await import('../src/services/compareService.mjs');
    // 7 周末 + 19 平日（当前真实测试号水平）→ 不足
    const daily = [];
    const weekendDates = ['2026-08-01', '2026-08-02', '2026-08-08', '2026-08-09', '2026-08-15', '2026-08-16', '2026-08-22'];
    for (let i = 3; i <= 28; i++) {
      const d = `2026-08-${String(i).padStart(2, '0')}`;
      const dow = new Date(`${d}T12:00:00`).getDay();
      const isWeekend = dow === 0 || dow === 6;
      if (!isWeekend && !weekendDates.includes(d)) daily.push({ date: d, avgPrice: 100 });
    }
    for (const d of weekendDates) daily.push({ date: d, avgPrice: 130 });
    const out = mod.buildWeekendPremium(daily, { weekendMinSamples: 8, weekdayMinSamples: 16 });
    assert.equal(out.weekendSamples, 7);
    assert.equal(out.sufficient, false, '7 周末样本不足 8 门槛');
    assert.ok(out.premiumPct != null, '系数仍可计算，由前端按 sufficient 决定展示');
  });

  test('buildWeekendPremium skips invalid and duplicate dates safely', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const daily = [
      { date: '2026-08-01', avgPrice: 0 },      // 无效价不计
      { date: '2026-08-01', avgPrice: 120 },     // 同日重复取一次（不重复计数）
      { date: '', avgPrice: 100 },               // 无日期不计
      { date: '2026-08-03', avgPrice: 100 },
    ];
    const out = mod.buildWeekendPremium(daily, { weekendMinSamples: 8, weekdayMinSamples: 16 });
    assert.equal(out.weekendSamples, 1, '重复周末日只计一次');
    assert.equal(out.weekdaySamples, 1);
    assert.equal(out.sufficient, false);
  });

  test('buildWeekendPremium empty input never throws', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const out = mod.buildWeekendPremium([], {});
    assert.equal(out.sufficient, false);
    assert.equal(out.weekendSamples, 0);
    assert.equal(out.weekdaySamples, 0);
  });

  test('aggregateDaily collapses same-day points into daily average', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const records = [
      { date: '2026-09-25', minPrice: 300 },
      { date: '2026-09-25', minPrice: 320 },
      { date: '2026-09-25', minPrice: 340 },
      { date: '2026-09-26', minPrice: 280 },
    ];
    const daily = mod.aggregateDaily(records);
    assert.equal(daily.length, 2);
    const d25 = daily.find((d) => d.date === '2026-09-25');
    assert.equal(d25.avgPrice, 320, '同日 3 个采集点取均价');
  });
});

describe('v2 M4 gap trend pure function', () => {
  const mySeries = [
    { date: '2026-09-20', price: 300 },
    { date: '2026-09-21', price: 300 },
    { date: '2026-09-22', price: 310 },
    { date: '2026-09-23', price: 310 },
    { date: '2026-09-24', price: 310 },
    { date: '2026-09-25', price: 310 },
  ];
  const compSeries = [
    { date: '2026-09-20', price: 290 },
    { date: '2026-09-22', price: 295 },
    { date: '2026-09-24', price: 280 },
    { date: '2026-09-25', price: 285 },
  ];

  test('buildGapTrend aligns common dates and computes gap series', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const out = mod.buildGapTrend(mySeries, compSeries, {});
    // 共同日：09-20 / 09-22 / 09-24 / 09-25
    assert.equal(out.series.length, 4, '仅取双方都有价的共同采集日');
    assert.deepEqual(out.series.map((p) => p.date), ['2026-09-20', '2026-09-22', '2026-09-24', '2026-09-25']);
    // gap = comp - mine：09-20 → -10
    assert.equal(out.series[0].gap, -10);
    assert.equal(out.latest, -25, '最新共同日 09-25: 285-310');
    assert.equal(out.sufficient, true, '共同日 ≥4');
  });

  test('buildGapTrend window slices most recent N days', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const out = mod.buildGapTrend(mySeries, compSeries, { windowDays: 2 });
    assert.equal(out.series.length, 2, '窗口取最近 2 个共同日');
    assert.deepEqual(out.series.map((p) => p.date), ['2026-09-24', '2026-09-25']);
  });

  test('buildGapTrend weekend projection requires premium sufficiency', async () => {
    const mod = await import('../src/services/compareService.mjs');
    // premium insufficient → 推演 null
    const out1 = mod.buildGapTrend(mySeries, compSeries, { weekendPremium: { sufficient: false, myPremiumPct: 0, compPremiumPct: 0 } });
    assert.equal(out1.projectedWeekendGap, null, '溢价不足门槛不得推演');
    // premium sufficient：my +10% comp +20%，myPrice 310 → 推演 = latest + (20-10)/100*310 = -25 + 31 = 6
    const out2 = mod.buildGapTrend(mySeries, compSeries, { weekendPremium: { sufficient: true, myPremiumPct: 10, compPremiumPct: 20 } });
    assert.equal(out2.projectedWeekendGap, 6, '按当前价差到周末的推演值');
  });

  test('buildGapTrend too few common days is insufficient', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const out = mod.buildGapTrend([{ date: '2026-09-25', price: 300 }], [{ date: '2026-09-25', price: 280 }], {});
    assert.equal(out.sufficient, false);
    assert.equal(out.series.length, 1);
  });
});

describe('v2 M4 stock compare pure function', () => {
  test('buildStockCompare builds rows with opportunity flag aligned to M3', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const myLatest = { minPrice: 200, soldOutRate: 30, hotelName: '我的酒店' };
    const compRecords = [
      { hotelId: 'compA', hotelName: '竞对A', minPrice: 250, soldOutRate: 85 },
      { hotelId: 'compB', hotelName: '竞对B', minPrice: 180, soldOutRate: 90 },
    ];
    const out = mod.buildStockCompare(myLatest, compRecords, {});
    assert.equal(out.rows.length, 3, '我 + 两家竞对');
    const mine = out.rows.find((r) => r.isMine);
    assert.equal(mine.soldOutRate, 30);
    assert.equal(mine.opportunity, false, '我方行无机会标记');
    const a = out.rows.find((r) => r.hotelId === 'compA');
    assert.equal(a.opportunity, true, '竞对A 高售罄且我价更低 → 机会');
    const b = out.rows.find((r) => r.hotelId === 'compB');
    assert.equal(b.opportunity, false, '竞对B 售罄高但我价更高 → 非机会');
  });

  test('buildStockCompare handles empty and invalid rows', async () => {
    const mod = await import('../src/services/compareService.mjs');
    const out = mod.buildStockCompare({ minPrice: 200, soldOutRate: null }, [], {});
    assert.equal(out.rows.length, 1, '仅我方行');
    assert.equal(out.rows[0].soldOutRate, null);
  });
});

describe('v2 M4 advice core consumes compare signals', () => {
  // 与真实 aiAdvice 链路一致：future7d 必须有远期价格样本，否则提前返回空样本建议
  const baseRecords = [{ minPrice: 300, soldOutRate: 10, rooms: [{ name: '大床房', minPrice: 300 }], nearby: [] }];
  const baseFuturePrices = [
    { date: '2026-09-26', avgPrice: 300, totalAvailableRooms: 10, soldOutRate: 10, rooms: [{ name: '大床房', minPrice: 300 }] },
    { date: '2026-09-27', avgPrice: 305, totalAvailableRooms: 10, soldOutRate: 10, rooms: [{ name: '大床房', minPrice: 305 }] },
  ];

  test('opportunity signal steers advice up with reason', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    const out = mod.buildRangeAdviceCore('future7d', baseRecords, baseFuturePrices, null, {
      compareSignals: { collectiveDropCount: 0, collectiveDropPct: 0, undercutCount: 0, opportunityCount: 2, competitorCount: 3, myPrice: 300 },
    });
    assert.equal(out.actionData.direction, 'up', '竞对高售罄机会窗口应推动提价倾向');
    assert.ok(out.actionData.reasonSignals.includes('compareOpportunity'), 'reasonSignals 应含 compareOpportunity');
    assert.ok(String(out.summary).includes('竞对') || String(out.action).includes('竞对'), '文案应提及竞对动态');
  });

  test('collective drop signal steers advice toward cautious hold/down', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    const out = mod.buildRangeAdviceCore('future7d', baseRecords, baseFuturePrices, null, {
      compareSignals: { collectiveDropCount: 2, collectiveDropPct: -6.5, undercutCount: 1, opportunityCount: 0, competitorCount: 3, myPrice: 300 },
    });
    assert.equal(out.actionData.direction, 'down', '竞对集体降价应推动谨慎/降价倾向');
    assert.ok(out.actionData.reasonSignals.includes('compareCollectiveDrop'), 'reasonSignals 应含 compareCollectiveDrop');
  });

  test('undercut on neutral base advice becomes cautious hold', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    const out = mod.buildRangeAdviceCore('future7d', baseRecords, baseFuturePrices, null, {
      compareSignals: { collectiveDropCount: 0, collectiveDropPct: 0, undercutCount: 1, opportunityCount: 0, competitorCount: 3, myPrice: 300 },
    });
    assert.equal(out.actionData.direction, 'hold', '无更强信号时被超车应保持谨慎 hold');
    assert.ok(out.actionData.reasonSignals.includes('compareUndercut'), 'reasonSignals 应含 compareUndercut');
  });

  test('primary signals take priority over compare signals', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    // 主店高售罄（hold_or_up）+ 竞对集体降价 —— 主店信号优先，仍是 hold_or_up
    const records = [{ minPrice: 300, soldOutRate: 80, rooms: [{ name: '大床房', minPrice: 300 }], nearby: [] }];
    const fp = [
      { date: '2026-09-26', avgPrice: 300, totalAvailableRooms: 10, soldOutRate: 80, rooms: [{ name: '大床房', minPrice: 300 }] },
      { date: '2026-09-27', avgPrice: 305, totalAvailableRooms: 10, soldOutRate: 80, rooms: [{ name: '大床房', minPrice: 305 }] },
    ];
    const out = mod.buildRangeAdviceCore('future7d', records, fp, null, {
      compareSignals: { collectiveDropCount: 2, collectiveDropPct: -6.5, undercutCount: 0, opportunityCount: 0, competitorCount: 3, myPrice: 300 },
    });
    assert.equal(out.actionData.direction, 'hold_or_up', '主店信号必须优先于竞对修正');
    assert.ok(!out.actionData.reasonSignals.includes('compareCollectiveDrop'), '主店命中时不应叠竞对降级信号');
  });

  test('without compare signals behavior stays compatible with M3', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    const out = mod.buildRangeAdviceCore('future7d', baseRecords, baseFuturePrices, null, {});
    assert.equal(out.actionData.direction, 'hold', '无竞对信号时回归默认行为');
    assert.ok(!JSON.stringify(out.actionData.reasonSignals).includes('compare'), '不得出现竞对信号标签');
  });

  test('competition config thresholds are respected', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    // opportunityMinCount=3：2 个机会不触发
    const out = mod.buildRangeAdviceCore('future7d', baseRecords, baseFuturePrices, null, {
      compareSignals: { collectiveDropCount: 0, collectiveDropPct: 0, undercutCount: 0, opportunityCount: 2, competitorCount: 3, myPrice: 300 },
      competitionConfig: { opportunityMinCount: 3, collectiveDropMinCount: 2, undercutHoldEnabled: true },
    });
    assert.equal(out.actionData.direction, 'hold', '机会数 2 < 配置阈值 3 不触发');
  });

  test('aiRuleConfig exposes competition section defaults', async () => {
    const mod = await import('../src/services/aiRuleConfig.mjs');
    const cfg = mod.DEFAULT_AI_RULE_CONFIG;
    assert.ok(cfg.competition, '缺少 competition 配置节');
    assert.equal(cfg.competition.opportunityMinCount, 1);
    assert.equal(cfg.competition.collectiveDropMinCount, 2);
    assert.equal(cfg.competition.undercutHoldEnabled, true);
  });
});

describe('v2 M4 entitlements double gating fields', () => {
  test('plan definitions expose premium gating for three-tier plans', async () => {
    const mod = await import('../src/services/entitlements.mjs');
    assert.equal(mod.DEFAULT_PLAN_DEFINITIONS.length, 3, '三档制：free/pro/enterprise');
    assert.ok(mod.DEFAULT_PLAN_DEFINITIONS.every((p) => p.code !== 'api'), 'api 档已删除');
    for (const p of mod.DEFAULT_PLAN_DEFINITIONS) {
      assert.equal(p.premiumCompareEnabled, p.code !== 'free', `${p.code} 高级对比门控`);
      assert.equal(p.stockFieldVisible, p.code !== 'free', `${p.code} 库存字段可见门控`);
      assert.equal(p.reportsAdvancedEnabled, p.code !== 'free', `${p.code} 周月报门控`);
      assert.equal(p.aiDailyReportEnabled, p.code !== 'free', `${p.code} AI 日报门控`);
      assert.equal(p.wecomGroupNotifyEnabled, p.code !== 'free', `${p.code} 企微群消息门控`);
    }
    assert.equal(mod.DEFAULT_PLAN_DEFINITIONS[1].alertCustomRuleEnabled, true, 'pro 可自建告警规则');
    assert.equal(mod.DEFAULT_PLAN_DEFINITIONS[0].alertCustomRuleEnabled, false, 'free 仅系统预设');
    const merged = mod.mergePlanDefinition(
      mod.DEFAULT_PLAN_DEFINITIONS[0],
      { premiumCompareEnabled: true },
      15
    );
    assert.equal(merged.premiumCompareEnabled, true, 'mergePlanDefinition 应合并后台覆盖');
  });
});

describe('v2 M4 compare route gating and redis cache contracts', () => {
  test('monitor compare route gates premium fields and caches payload', () => {
    const src = read('../src/routes/monitor.mjs');
    assert.ok(src.includes('premiumCompareEnabled'), 'compare 路由必须做高级对比门控');
    assert.ok(src.includes('delete payload.weekendPremium') || (src.includes('delete') && src.includes('weekendPremium')), 'free 响应必须裁剪 weekendPremium');
    assert.ok(src.includes('cacheGet') || src.includes('cacheSet'), 'compare 装配层应接 Redis 缓存');
  });

  test('scrapeService invalidates compare cache after competitor persistence', () => {
    const src = read('../src/services/scrapeService.mjs');
    assert.ok(src.includes('cacheDel'), '竞对落库后必须失效 compare 缓存');
    assert.ok(src.includes('compare:'), '缓存 key 前缀 compare:');
  });

  test('aiAdvice passes competition config into advice core', () => {
    const src = read('../src/routes/aiAdvice.mjs');
    assert.ok(src.includes('competitionConfig'), 'aiAdvice 应把 competition 配置传入 adviceCore');
    assert.ok(/ruleConfig\?*\.competition/.test(src), '从 aiRuleConfig 的 competition 节读取');
  });
});

describe('v2 M4 frontend contracts', () => {
  test('CompetitorHub renders premium cards with PRO placeholder', () => {
    const src = read('../../frontend-h5/src/pages/CompetitorHub.vue');
    assert.ok(src.includes('数据积累中'), '溢价卡需处理数据积累中状态');
    assert.ok(src.includes('升级') || src.includes('专业版'), 'PRO 占位需引导升级');
    assert.ok(src.includes('StockCompare') || src.includes('stockCompare'), '库存对比卡');
    assert.ok(src.includes('GapTrend') || src.includes('gapTrend'), '价差走势卡');
  });

  test('GapTrend component exists with weekend projection placeholder', () => {
    const src = read('../../frontend-h5/src/components/GapTrend.vue');
    assert.ok(src.includes('polyline'), '延续 SVG polyline 图表范式');
    assert.ok(src.includes('推演') || src.includes('projected'), '需展示周末推演或其占位');
  });

  test('AiAdviceDetail page replaces dead analytics route', () => {
    const routerSrc = read('../../frontend-h5/src/router/index.ts');
    assert.ok(routerSrc.includes("/decision/ai/"), '新 AI 详情子路由');
    assert.ok(routerSrc.includes("AiAdviceDetail"), 'AiAdviceDetail 组件引用');
    const hubSrc = read('../../frontend-h5/src/pages/DecisionHub.vue');
    assert.ok(hubSrc.includes('/decision/ai/'), 'goAiDetail 必须改跳新路由');
    assert.ok(!hubSrc.includes("router.push(`/analytics/"), '旧死链跳转必须移除');
  });

  test('DecisionHub exposes compare insight card without billing copy', () => {
    const src = read('../../frontend-h5/src/pages/DecisionHub.vue');
    assert.ok(src.includes('竞对动态解读'), 'AI Tab 需含竞对动态解读卡');
    assert.ok(!src.includes('消耗积分') && !src.includes('耗积分'), 'M4 决策：收费后置，不得出现计费文案');
  });

  test('compare basis copy includes percent and natural wording', () => {
    const src = read('../../frontend-h5/src/pages/DecisionHub.vue');
    // formatBasisValue 对比类文案：补 % 且语序自然化
    assert.ok(src.includes('低于你'), '对比类 basis 文案应为「低于你」口径');
  });
});

// v2 M4 运行时验证发现的读侧缺陷：竞对身份记录污染主店读取
// 场景：酒店 H 既是用户的主监控店（主采形态：nearby/futurePrices 齐全），又同时是
// 该用户另一家店的竞对（竞对形态：同日 upsert 落库，天然无 nearby/futurePrices）。
// 竞对补采比主采晚 → scrapedAt 更大 → 读侧 sort by scrapedAt desc 时竞对形态记录抢先，
// compare 装配与 AI 建议把「无 nearby/无远期价格」误当数据缺失。
describe('v2 M4 dual-identity record tolerance on read side', () => {
  test('record shape helper exists to tell main-scrape from competitor-scrape form', async () => {
    const mod = await import('../src/services/compareService.mjs');
    assert.equal(typeof mod.isMainFormRecord, 'function', 'compareService 需要导出记录形态判定（主采形态 vs 竞对补采形态）');
    // 主采形态：nearby 非空 / futurePrices 非空 / 带 raw 原始响应（任一成立）
    assert.equal(mod.isMainFormRecord({ nearby: [], futurePrices: [], raw: { ok: 1 } }), true, '带 raw 即主采完整落库');
    assert.equal(mod.isMainFormRecord({ nearby: [{ hotelId: 'X' }], futurePrices: [] }), true);
    assert.equal(mod.isMainFormRecord({ futurePrices: [{ date: '2026-09-27' }] }), true);
    // 竞对/残缺形态：空数组 + 无 raw（生产实测：竞对补采 upsert 留下 futurePrices:[]，首采失败留空 nearby）
    assert.equal(mod.isMainFormRecord({ nearby: [], futurePrices: [] }), false, '双空数组且无 raw = 竞对/残缺形态');
    assert.equal(mod.isMainFormRecord({ minPrice: 219, rooms: [] }), false, '字段全缺 = 非主采');
    // null 视为缺失（防脏数据）
    assert.equal(mod.isMainFormRecord({ nearby: null, futurePrices: null }), false);
  });

  test('monitor compare payload picks latest main-form record and falls back across days', () => {
    const src = read('../src/routes/monitor.mjs');
    assert.ok(src.includes('isMainFormRecord'), 'compare 装配必须用形态判定选基座记录，排除竞对身份记录');
    assert.ok(src.includes('COMPETITOR_FORM'), '竞对形态记录应有显式标记处理（不静默吞掉，可观测）');
  });

  test('aiAdvice buildDetailForHotel excludes competitor-form records from today base', () => {
    const src = read('../src/routes/aiAdvice.mjs');
    assert.ok(src.includes('isMainFormRecord'), 'AI 建议的当日基座选择必须排除竞对身份记录');
  });

  test('aiAdvice compareData assembly uses main-form record not bare latest', () => {
    const src = read('../src/routes/aiAdvice.mjs');
    // compareData 组装块同样面临双身份抢先：裸 findOne sort scrapedAt desc 会命中竞对形态记录（nearby 空 → 信号全 0）
    assert.ok(src.includes('main-form'), 'compareData 组装应基于主形态记录（main-form）');
    const assemblyIdx = src.indexOf('let compareData = null');
    const assemblyEnd = src.indexOf('extractSignalsFromCompare(compareData)', assemblyIdx);
    const assembly = src.slice(assemblyIdx, assemblyEnd);
    assert.ok(assemblyIdx >= 0 && assemblyEnd > assemblyIdx, 'compareData 组装块存在');
    assert.ok(assembly.includes('isMainFormRecord'), '组装块内基座选择必须用 isMainFormRecord 过滤');
  });

  test('adviceCore tolerates all-competitor-form records without false missing-sample verdict', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    // 全竞对形态（无 rooms 结构细节）时 buildFuture7dAdvice 不应抛错，且给出样本不足结论
    const base = [{ minPrice: 300, soldOutRate: 10, nearby: [] }];
    const out = mod.buildRangeAdviceCore('future7d', base, [], {}, {});
    // 无样本走降级路径：sampleCount 在顶层（与 actionData 生成前结构一致）
    assert.equal((out.actionData?.sampleCount ?? out.sampleCount), 0, '无远期价格样本时 sampleCount=0');
    assert.ok(!out.summary.includes('竞对'), '无 compare 信号时 summary 不应出现竞对字样');
  });
});
