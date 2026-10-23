// 第三轮（2026-10-18）：
//   A. 生产接线修复：buildAiAdvice 增加 snapshot.history（45 天全量），信号全部吃 history 而非 7 天 records
//   B. 房型分层建议：每个房型在自己 30 天价格分布里的位置 → 该降哪个/该提哪个
//   C. 节假日日历：本地节假日表 + 假期临近提示（景区店刚需）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { extractRoomTierSignals, extractHolidaySignal } from '../src/services/adviceCore.mjs';
import { buildAiAdvice } from '../src/services/scrapeService.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// ============ A. history 接线 ============
describe('buildAiAdvice 使用 snapshot.history（45 天全量）', () => {
  // records = 仅 7 天（模拟生产 projection 查询）；history = 45 天（含周几规律）
  const mkRecords = (days, priceFn) => {
    const recs = [];
    const today = new Date();
    for (let i = days; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: priceFn(d), nearby: [{ minPrice: 250 }] });
    }
    return recs;
  };

  it('records 只有 7 天时，历史规律/竞对画像/回看从 history 取数', () => {
    // 45 天历史：周五/周六 350，平日 250（明显周几规律）
    const history = mkRecords(45, d => (d.getDay() === 5 || d.getDay() === 6) ? 350 : 250);
    // 7 天 records：全 250（自身无周几规律）
    const records = mkRecords(7, () => 250);
    const advice = buildAiAdvice(records, {
      rooms: [], nearby: [{ minPrice: 250 }], futurePrices: [], history,
    });
    // dowProfile 应来自 history（45 天里有周五周六样本）
    assert.ok(advice.historicalPatterns, '应输出 historicalPatterns');
    assert.ok(advice.historicalPatterns.dowProfile.length >= 1,
      'dowProfile 应有显著日（来自 history 而非 7 天 records）');
  });

  it('不传 history 时回退用 records（向后兼容）', () => {
    const records = mkRecords(45, d => (d.getDay() === 5 || d.getDay() === 6) ? 350 : 250);
    const advice = buildAiAdvice(records, { rooms: [], nearby: [{ minPrice: 250 }], futurePrices: [] });
    assert.ok(advice.historicalPatterns?.dowProfile?.length >= 1, 'records 里有规律也应识别');
  });
});

// ============ B. 房型分层 ============
describe('extractRoomTierSignals 房型分层', () => {
  // 大床房：历史 200-220，今天 260（高位）；套房：历史 400-420，今天 380（低位）
  function buildRoomHistory() {
    const recs = [];
    const today = new Date();
    for (let i = 30; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({
        date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 260,
        rooms: [
          { name: '大床房', minPrice: 200 + (i % 5) * 5 },
          { name: '套房', minPrice: 400 + (i % 5) * 5 },
        ],
      });
    }
    return recs;
  }
  const currentRooms = [
    { name: '大床房', minPrice: 260 },
    { name: '套房', minPrice: 380 },
  ];

  it('当前价在房型自身历史分布的位置（高位/低位识别）', () => {
    const t = extractRoomTierSignals(buildRoomHistory(), currentRooms);
    assert.equal(t.tiers.length, 2);
    const bed = t.tiers.find(x => x.name === '大床房');
    const suite = t.tiers.find(x => x.name === '套房');
    assert.equal(bed.position, 'high', '大床房 260 vs 历史 200-220 应为高位');
    assert.equal(suite.position, 'low', '套房 380 vs 历史 400-420 应为低位');
  });

  it('历史不足 8 天的房型不产出（防拍脑袋）', () => {
    const short = buildRoomHistory().slice(-5);
    const t = extractRoomTierSignals(short, currentRooms);
    assert.equal(t.tiers.length, 0);
  });

  it('buildAiAdvice：down 建议时给「该降哪个房型」的分层指引', () => {
    // 触发 down：比对手贵 15% 以上
    const history = buildRoomHistory().map(r => ({ ...r, nearby: [{ minPrice: 200 }] }));
    const records = history.slice(-7);
    const advice = buildAiAdvice(records, {
      rooms: currentRooms,
      nearby: [{ name: '对手', minPrice: 200 }],
      futurePrices: [],
      history,
    });
    assert.equal(advice.actionData.direction, 'down', '前置：应走降价分支');
    assert.match(advice.action, /套房|大床房/, '降价建议应点名具体房型: ' + advice.action);
  });
});

// ============ C. 节假日日历 ============
describe('extractHolidaySignal 节假日信号', () => {
  it('元旦前 4 天 → 信号产出（名称+天数）', () => {
    const s = extractHolidaySignal('2026-12-28');
    assert.ok(s, '应产出节假日信号');
    assert.equal(s.name, '元旦');
    assert.equal(s.daysUntil, 4);
  });

  it('距假期 >30 天 → 不产出（不过度打扰）', () => {
    const s = extractHolidaySignal('2026-11-10');
    assert.equal(s, null, '距元旦 52 天，不应产出');
  });

  it('假期当天/假期内 → daysUntil 为 0 或负数', () => {
    const s = extractHolidaySignal('2027-01-01');
    assert.ok(s && s.daysUntil <= 0, '元旦当天 daysUntil 应 ≤0');
  });
});

// ============ D. LLM payload 补全 ============
describe('LLM payload 补全（竞对画像/房型分层/节假日）', () => {
  it('aiAdviceLlm payload 包含 competitorProfiles/roomTier/holidaySignal', () => {
    const src = readSrc('../src/services/aiAdviceLlm.mjs');
    assert.match(src, /competitorProfiles/, 'payload 应透传 competitorProfiles');
    assert.match(src, /roomTier/, 'payload 应透传 roomTier');
    assert.match(src, /holidaySignal/, 'payload 应透传 holidaySignal');
  });
});
