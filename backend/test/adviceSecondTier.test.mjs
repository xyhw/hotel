// 第二梯队三项（2026-10-18）：竞对个体画像 + 盈亏平衡提示 + marketSyncPct 接入
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { extractCompetitorProfiles } from '../src/services/adviceCore.mjs';
import { buildAiAdvice } from '../src/services/scrapeService.mjs';

// ============ 1. 竞对个体画像 ============
// 构造 30 天历史：竞对A 是跟风者（我每次调价它 24h 内同向），竞对B 独立
function buildCompHistory() {
  const recs = [];
  const today = new Date();
  for (let i = 30; i >= 1; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const date = d.toISOString().slice(0, 10);
    // 我每 3 天调一次价：240 ↔ 260 交替
    const myPrice = (Math.floor(i / 3) % 2 === 0) ? 240 : 260;
    // 竞对A（跟风者）：与我同向（滞后一天体现为序列同构）
    const aPrice = myPrice - 10;
    // 竞对B（独立者）：固定价
    const bPrice = 250;
    recs.push({
      date, scrapedAt: d, minPrice: myPrice,
      nearby: [
        { name: '竞对A', minPrice: aPrice },
        { name: '竞对B', minPrice: bPrice },
      ],
    });
  }
  return recs;
}

describe('extractCompetitorProfiles 竞对个体画像', () => {
  it('跟风者识别：我动它必跟的竞对 followRate 高', () => {
    const p = extractCompetitorProfiles(buildCompHistory());
    assert.ok(p.profiles.length === 2, '应有 2 家竞对画像');
    const a = p.profiles.find(x => x.name === '竞对A');
    const b = p.profiles.find(x => x.name === '竞对B');
    assert.ok(a.followRate >= 70, '竞对A 跟风率应 ≥70%，实际 ' + a.followRate);
    assert.ok(b.followRate < 70, '竞对B 固定价不跟风，实际 ' + b.followRate);
  });

  it('样本不足（竞对覆盖 <14 天）不产出画像', () => {
    const short = buildCompHistory().slice(-10);
    const p = extractCompetitorProfiles(short);
    assert.equal(p.profiles.length, 0);
  });

  it('buildAiAdvice 输出 competitorProfiles（供文案与 LLM 消费）', () => {
    const advice = buildAiAdvice(buildCompHistory(), { rooms: [], nearby: [{ name: '竞对A', minPrice: 230 }, { name: '竞对B', minPrice: 250 }], futurePrices: [] });
    assert.ok(advice.competitorProfiles, '应输出 competitorProfiles');
    assert.equal(advice.competitorProfiles.profiles.length, 2);
  });
});

// ============ 2. 盈亏平衡提示 ============
describe('盈亏平衡提示（降价建议的数学账）', () => {
  // 构造：比对手贵 15% → down 分支
  function buildDownHistory() {
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({
        date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 300,
        nearby: [{ name: '对手', minPrice: 260 }],
      });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 300, nearby: [{ name: '对手', minPrice: 260 }] });
    return recs;
  }

  it('down 建议时追加「多卖几间才回本」的数学账', () => {
    const advice = buildAiAdvice(buildDownHistory(), {
      rooms: [{ name: '大床房', minPrice: 300, stock: 5 }],
      nearby: [{ name: '对手', minPrice: 260 }],
      futurePrices: [],
    });
    assert.equal(advice.actionData.direction, 'down', '前置：应触发降价分支');
    assert.match(advice.action, /多卖|回本/, '降价建议应附盈亏平衡账: ' + advice.action);
  });

  it('非 down 建议不硬加盈亏提示', () => {
    // hold 场景：价格与对手持平
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({
        date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 250,
        nearby: [{ name: '对手', minPrice: 250 }],
      });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 250, nearby: [{ name: '对手', minPrice: 250 }] });
    const advice = buildAiAdvice(recs, { rooms: [], nearby: [{ name: '对手', minPrice: 250 }], futurePrices: [] });
    assert.doesNotMatch(advice.action, /多卖.*回本/, 'hold 建议不应有盈亏账: ' + advice.action);
  });
});

// ============ 3. marketSyncPct 接入文案 ============
describe('marketSyncPct 接入（价格战高危提示）', () => {
  it('高联动市场（≥65%）的降价建议追加「全圈会跟着降」警示', () => {
    // 构造高联动：我与对手每天同向小幅波动
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const drift = (i % 2 === 0) ? 10 : -10; // 双方同日同向
      recs.push({
        date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 300 + drift,
        nearby: [{ name: '对手', minPrice: 260 + drift }, { name: '对手2', minPrice: 258 + drift }],
      });
    }
    recs.push({ date: today.toISOString().slice(0, 10), scrapedAt: today, minPrice: 300, nearby: [{ name: '对手', minPrice: 260 }, { name: '对手2', minPrice: 258 }] });
    const advice = buildAiAdvice(recs, { rooms: [], nearby: [{ name: '对手', minPrice: 260 }, { name: '对手2', minPrice: 258 }], futurePrices: [] });
    // 无论最终走哪个分支，若 marketSyncPct 高且建议含降价，应有联动警示
    const hist = advice.historicalPatterns;
    if (hist?.marketSyncPct >= 65 && advice.actionData.direction === 'down') {
      assert.match(advice.action, /跟着降|联动|整个圈/, '高联动市场的降价建议应有警示: ' + advice.action);
    }
  });
});
