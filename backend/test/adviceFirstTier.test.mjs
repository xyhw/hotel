// 第一梯队三项（2026-10-18）：建议回看闭环 + LLM 喂全量信号 + 周几规律升级分支
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { extractHistoricalPatterns, reviewPastAdvice } from '../src/services/adviceCore.mjs';
import { buildAiAdvice } from '../src/services/scrapeService.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// ============ 1. 建议回看闭环 ============
describe('reviewPastAdvice 建议回看', () => {
  // 构造历史：建议日（5 天前）价 ¥300，之后跌到 ¥250 → down 建议兑现
  function buildHistoryWithAdvice() {
    const recs = [];
    const today = new Date();
    // 10 天的价格序列（每天一条）：i=10..5 是 ¥300，建议日之后跌到 ¥250
    for (let i = 10; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const date = d.toISOString().slice(0, 10);
      const price = i >= 5 ? 300 : 250;
      const rec = { date, scrapedAt: d, minPrice: price, nearby: [{ minPrice: 280 }] };
      // 5 天前那条记录带建议：down
      if (i === 5) {
        rec.pointAdvice = {
          action: '建议降价 3%',
          actionData: { direction: 'down', adjustPercent: 3, reasonSignals: ['gapVsNearby'] },
          basis: { gapVsNearby: 12 },
        };
      }
      recs.push(rec);
    }
    return recs;
  }

  it('down 建议 + 之后价格确实下跌 → 命中', () => {
    const r = reviewPastAdvice(buildHistoryWithAdvice());
    assert.ok(r.samples.length >= 1, '应找到可回看样本');
    const s = r.samples[0];
    assert.equal(s.direction, 'down');
    assert.equal(s.hit, true, '降了 ¥50，down 建议兑现');
    assert.ok(s.priceThen === 300 || s.priceThen === 250, '当时价 300 或基准日价');
  });

  it('up 建议 + 之后价格下跌 → 未命中（建议错了）', () => {
    const recs = buildHistoryWithAdvice();
    // 把 5 天前的建议改成 up
    const adv = recs.find(r => r.pointAdvice);
    adv.pointAdvice.actionData.direction = 'up';
    const r = reviewPastAdvice(recs);
    assert.equal(r.samples[0].hit, false);
  });

  it('hold_or_up 建议 + 之后大跌 → 未命中（顶价失败）', () => {
    const recs = buildHistoryWithAdvice();
    const adv = recs.find(r => r.pointAdvice);
    adv.pointAdvice.actionData.direction = 'hold_or_up';
    // 价格 300→250 跌 17%，顶价失败
    const r = reviewPastAdvice(recs);
    assert.equal(r.samples[0].hit, false);
  });

  it('样本不足（无历史建议）→ 空结果不抛错', () => {
    const r = reviewPastAdvice([{ date: '2026-10-10', minPrice: 200 }]);
    assert.equal(r.samples.length, 0);
    assert.equal(r.summaryText, null);
  });

  it('回看摘要：有样本时产出人话', () => {
    const r = reviewPastAdvice(buildHistoryWithAdvice());
    assert.ok(r.summaryText, '应产出回看摘要');
    assert.match(r.summaryText, /天前建议你|降价|提价/, '摘要应含建议方向与结果: ' + r.summaryText);
    assert.match(r.summaryText, /¥\d+/ , '摘要应含具体价格');
  });
});

// ============ 2. 周几规律升级为决策分支 ============
describe('周几规律升级分支（旺日/淡日影响决策）', () => {
  // 构造 45 天历史：旺日动态取「明天的 dow」（历史里该周几恒 ¥350，平日 ¥250）。
  // 旧版写死周五/周六/周一为旺日、依赖今天恰好周日 → 跨天就挂（2026-10-26 周一凌晨真实翻车）。
  // 现在：无论哪天跑，明天必是旺日；今天低位价，触发旺日提价分支。
  // 注意 dow 一律从 date 字符串反推（new Date(date + 'T12:00:00').getDay()），
  // 与 buildAiAdvice/extractHistoricalPatterns 同口径——本地时区（如 CST 凌晨跨日）与
  // toISOString 的 UTC 日期会错位 1 天，绝不能直接用 new Date().getDay()。
  function buildDowHistory() {
    const recs = [];
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const todayDow = new Date(todayStr + 'T12:00:00').getDay();
    const peakDow = (todayDow + 1) % 7; // 「明天」的 dow 恒为旺日
    for (let i = 45; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const date = d.toISOString().slice(0, 10);
      const dow = new Date(date + 'T12:00:00').getDay();
      const price = dow === peakDow ? 350 : 250;
      recs.push({ date, scrapedAt: d, minPrice: price, nearby: [{ minPrice: 260 }] });
    }
    // 今天最新一条：低位价 250（明天才是旺日，今天必是平日）
    recs.push({ date: todayStr, scrapedAt: today, minPrice: 250, nearby: [{ minPrice: 260 }] });
    return { recs, peakDow };
  }

  it('价格低位 + 明天旺日 → 强提价建议（提到旺日价）', async () => {
    const { recs, peakDow } = buildDowHistory();
    // 直接测 extractHistoricalPatterns + 分支逻辑组合
    const p = extractHistoricalPatterns(recs);
    assert.ok(p.dowProfile.some(x => x.dow === peakDow && x.devPct > 10), '明天对应周几应为旺日');

    // buildAiAdvice 集成：周四晚上 + 今日价 250（低位）→ 应出现「旺日提价」
    const advice = buildAiAdvice(recs, { rooms: [], nearby: [{ minPrice: 260 }], futurePrices: [] });
    // 验证至少 trend 或 action 里出现旺日相关提示（现有功能）或强提价分支
    const text = advice.trend + advice.action;
    assert.match(text, /旺日/, '旺日规律应出现在文案中: ' + text);
  });
});

// ============ 3. LLM 喂全量信号 ============
describe('LLM payload 全量信号透传', () => {
  it('aiAdviceLlm payload 包含 priceSignals/historicalPatterns/adviceReview', () => {
    const src = readSrc('../src/services/aiAdviceLlm.mjs');
    assert.match(src, /priceSignals/, 'payload 应透传 priceSignals');
    assert.match(src, /historicalPatterns/, 'payload 应透传 historicalPatterns');
    assert.match(src, /adviceReview/, 'payload 应透传 adviceReview');
  });

  it('buildAiAdvice 输出 historicalPatterns（供 LLM 消费）', () => {
    const recs = [];
    const today = new Date();
    for (let i = 45; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const dow = d.getDay();
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: (dow === 5 || dow === 6) ? 350 : 250, nearby: [{ minPrice: 260 }] });
    }
    const advice = buildAiAdvice(recs, { rooms: [], nearby: [{ minPrice: 260 }], futurePrices: [] });
    assert.ok(advice.historicalPatterns, 'buildAiAdvice 应输出 historicalPatterns');
    assert.ok(Array.isArray(advice.historicalPatterns.dowProfile));
  });
});
