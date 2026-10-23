// 丰富三件套（2026-10-19）：
//   #3 「为什么这么建议」补新信号翻译（marketCooling/selfHigh/selfLow/dowPeak/allUndercut）
//   #1 参考价位带：提价/降价建议给出具体金额（老板思维：挂 ¥258 而不是 +3%）
//   #2 未来挂价叙事：远期曲线峰日/回落讲成「你自己的系统预期」
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildAiAdvice } from '../src/services/scrapeService.mjs';
import { handleAibotCommand } from '../src/aibot/commandRouter.mjs';

// ============ #1 参考价位带 ============
describe('参考价位带（建议给具体金额）', () => {
  it('提价建议给出具体挂价金额（+3% → ¥258）', () => {
    // 我 250 vs 对手 280（便宜 10.7% ≥8% → up 分支）
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 250, nearby: [{ name: '对手', minPrice: 280 }] });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 250, nearby: [{ name: '对手', minPrice: 280 }] });
    const advice = buildAiAdvice(recs, { rooms: [], nearby: [{ name: '对手', minPrice: 280 }], futurePrices: [] });
    assert.equal(advice.actionData.direction, 'up', '前置：应触发提价分支');
    assert.match(advice.action, /¥258/, '应给出具体挂价 258（250×1.03）: ' + advice.action);
  });

  it('旺日强提价给出历史旺日均价作为目标价', () => {
    // 构造：明天那个 dow 历史价 ¥350（旺日，+58% vs 整体均值 ¥221），其余天 ¥200；今天卖 ¥190（低位）
    const today = new Date();
    const tomorrowDow = (today.getDay() + 1) % 7;
    const recs = [];
    for (let i = 45; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const price = d.getDay() === tomorrowDow ? 350 : 200;
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: price, nearby: [{ name: '对手', minPrice: 220 }] });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 190, nearby: [{ name: '对手', minPrice: 220 }] });
    const advice = buildAiAdvice(recs, { rooms: [], nearby: [{ name: '对手', minPrice: 220 }], futurePrices: [] });
    assert.ok(advice.actionData.reasonSignals.includes('dowPeak'), '前置：应触发旺日分支，实际: ' + JSON.stringify(advice.actionData));
    assert.match(advice.action, /¥350/, '应给出历史旺日均价作为目标价: ' + advice.action);
  });

  it('降价建议给出具体降到金额（-3% → ¥291）', () => {
    // 我 300 vs 对手 260（贵 15% ≥10% → down 分支）
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 300, nearby: [{ name: '对手', minPrice: 260 }] });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 300, nearby: [{ name: '对手', minPrice: 260 }] });
    const advice = buildAiAdvice(recs, { rooms: [{ name: '大床房', minPrice: 300 }], nearby: [{ name: '对手', minPrice: 260 }], futurePrices: [] });
    assert.equal(advice.actionData.direction, 'down', '前置：应触发降价分支');
    assert.match(advice.action, /¥291/, '应给出具体降价金额 291（300×0.97）: ' + advice.action);
  });
});

// ============ #2 未来挂价叙事 ============
describe('未来挂价叙事（你自己的系统预期）', () => {
  const baseRecs = () => {
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 250, nearby: [{ name: '对手', minPrice: 250 }] });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 250, nearby: [{ name: '对手', minPrice: 250 }] });
    return recs;
  };
  const mkFuture = (n, price) => Array.from({ length: n }, (_, k) => {
    const d = new Date(Date.now() + (k + 1) * 86400000);
    return { date: d.toISOString().slice(0, 10), avgPrice: price, minPrice: price, rooms: [{ minPrice: price }] };
  });

  it('远期峰日显著高于今天 → 讲「你自己的系统预期那天旺」', () => {
    const future = mkFuture(7, 250).map((f, idx) => (idx === 4 ? { ...f, minPrice: 300, avgPrice: 300, rooms: [{ minPrice: 300 }] } : f));
    const advice = buildAiAdvice(baseRecs(), { rooms: [], nearby: [{ name: '对手', minPrice: 250 }], futurePrices: future });
    assert.match(advice.trend, /¥300/, 'trend 应讲出峰日价: ' + advice.trend);
    assert.match(advice.trend, /预期|别.*贱卖|挂到/, '应讲「你自己的系统预期」: ' + advice.trend);
  });

  it('未来整体低于今天 → 讲「预期后面需求回落，今天有客就别攥着」', () => {
    const future = mkFuture(7, 220); // -12%
    const advice = buildAiAdvice(baseRecs(), { rooms: [], nearby: [{ name: '对手', minPrice: 250 }], futurePrices: future });
    assert.match(advice.trend, /回落|攥/, '应讲需求回落: ' + advice.trend);
  });

  it('曲线平坦（±10% 内）→ 不硬加叙事', () => {
    const future = mkFuture(7, 245); // -2%
    const advice = buildAiAdvice(baseRecs(), { rooms: [], nearby: [{ name: '对手', minPrice: 250 }], futurePrices: future });
    assert.doesNotMatch(advice.trend, /攥|贱卖/, '平坦曲线不硬加: ' + advice.trend);
  });
});

// ============ #3 为什么段落补新信号翻译 ============
describe('为什么这么建议（新信号翻译）', () => {
  const BINDING = { hotelId: 'H1', hotelName: '测试店', chatid: 'C1', status: 'active', userId: 'u1' };
  const FRAME = (content) => ({
    botId: 'b1', event: 'message.text',
    frame: { body: { chatid: 'C1', chattype: 'group', from: { userid: 'u1' }, text: { content } } },
  });
  const reply = async (deps) => {
    const out = await handleAibotCommand(FRAME('@酒店助手 建议'), deps);
    assert.equal(out.kind, 'reply');
    return out.content;
  };

  it('marketCooling + selfLow + undercut → 翻译成对手降价/低位/被超车', async () => {
    const text = await reply({
      findActiveByChatid: async () => BINDING,
      getAdvice: async () => ({
        hotelName: '测试店', summary: 's', trend: 't', inventory: 'i', action: 'a',
        generatedAt: new Date(),
        basis: { marketTrendPct: -2.2, selfPercentile: 5, undercutCount: 3 },
        reasonSignals: ['marketCooling', 'undercut', 'selfLow'],
      }),
    });
    assert.match(text, /集体降价/, 'marketCooling 应翻译: ' + text);
    assert.match(text, /低位/, 'selfLow 应翻译: ' + text);
    assert.match(text, /3 家对手比.*便宜|比你便宜/, 'undercut 应翻译: ' + text);
  });

  it('marketWarming + selfHigh + allUndercut → 翻译成对手涨价/高位/全部超车', async () => {
    const text = await reply({
      findActiveByChatid: async () => BINDING,
      getAdvice: async () => ({
        hotelName: '测试店', summary: 's', trend: 't', inventory: 'i', action: 'a',
        generatedAt: new Date(),
        basis: { marketTrendPct: 5.1, selfPercentile: 85, undercutCount: 3, competitorCount: 3 },
        reasonSignals: ['marketWarming', 'selfHigh', 'allUndercut'],
      }),
    });
    assert.match(text, /涨价|升温/, 'marketWarming 应翻译: ' + text);
    assert.match(text, /高位/, 'selfHigh 应翻译: ' + text);
    assert.match(text, /全部比你便宜/, 'allUndercut 应翻译: ' + text);
  });

  it('dowPeak → 翻译成旺日提醒', async () => {
    const text = await reply({
      findActiveByChatid: async () => BINDING,
      getAdvice: async () => ({
        hotelName: '测试店', summary: 's', trend: 't', inventory: 'i', action: 'a',
        generatedAt: new Date(),
        basis: {},
        reasonSignals: ['dowPeak', 'selfLow'],
      }),
    });
    assert.match(text, /旺日/, 'dowPeak 应翻译: ' + text);
  });
});
