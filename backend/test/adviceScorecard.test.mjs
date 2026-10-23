// 建议复盘（2026-10-18）：单个回看（每次只看上一条）升级为批量统计——
// 过去 30 天所有建议的方向命中率，机器人「复盘」命令一键查看。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildAdviceScorecard } from '../src/services/adviceCore.mjs';
import { handleAibotCommand, parseIntent } from '../src/aibot/commandRouter.mjs';

// 构造 30 天历史：每天一条记录；指定天带建议
// 价格轨迹：i≥21（含）都是 ¥300，i≤20 跌到 ¥250——
// 下跌发生在 21 天前→20 天前之间：down 建议放在 22/23 天前（下跌落在回看窗口内）命中；
// hold 放在 21 天前（第二天就跌 → 稳价失败未命中）；up 放在 12/10/8 天前（价格持平未命中）
function buildHistory() {
  const recs = [];
  const today = new Date();
  for (let i = 30; i >= 1; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const date = d.toISOString().slice(0, 10);
    const price = i >= 21 ? 300 : 250;
    const rec = { date, scrapedAt: d, minPrice: price };
    // 21 天前：hold 建议（第二天就跌 17% → 未命中）
    if (i === 21) rec.pointAdvice = { actionData: { direction: 'hold' } };
    // 22/23 天前：down 建议（1-3 天窗口内赶上下跌 → 命中 ×2）
    if (i === 22 || i === 23) rec.pointAdvice = { actionData: { direction: 'down' } };
    // 12/10/8 天前：up 建议（价格持平 → 未命中 ×3）
    if (i === 12 || i === 10 || i === 8) rec.pointAdvice = { actionData: { direction: 'up' } };
    // 1 天前：up 建议（未满 3 天 → 不计入回看）
    if (i === 1) rec.pointAdvice = { actionData: { direction: 'up' } };
    recs.push(rec);
  }
  return recs;
}

describe('buildAdviceScorecard 建议复盘聚合', () => {
  it('按日聚合建议、≥3 天龄回看、分方向统计命中率', () => {
    const sc = buildAdviceScorecard(buildHistory());
    // 7 天有建议（hold×1 + down×2 + up×3 + 1 天前的 up×1）；可回看 6 天
    assert.equal(sc.totalAdviceDays, 7, '7 天有建议');
    assert.equal(sc.reviewableDays, 6, '1 天前的未满 3 天龄不计');
    // down ×2 命中（赶上 300→250 的下跌）；hold ×1 未命中（第二天就跌）；up ×3 未命中（价格持平）
    assert.equal(sc.byDirection.down.total, 2);
    assert.equal(sc.byDirection.down.hits, 2);
    assert.equal(sc.byDirection.hold.hits, 0);
    assert.equal(sc.byDirection.up.hits, 0);
    assert.equal(sc.hits, 2);
    assert.equal(sc.hitRate, Math.round((2 / 6) * 100));
  });

  it('最近判断失误可追溯（列出未命中的建议）', () => {
    const sc = buildAdviceScorecard(buildHistory());
    assert.ok(sc.recentMisses.length >= 1, '应列出未命中建议');
    const firstMiss = sc.recentMisses[0];
    assert.ok(firstMiss.date && firstMiss.direction && firstMiss.changePct != null);
  });

  it('无可回看建议 → 空结果不抛错', () => {
    const sc = buildAdviceScorecard([{ date: '2026-10-10', minPrice: 200 }]);
    assert.equal(sc.totalAdviceDays, 0);
    assert.equal(sc.hitRate, null);
  });

  it('同一天多条建议只按当日最后一条算（防一天 20 次采集灌水）', () => {
    const recs = [];
    const today = new Date();
    // 5 天前那天：20 条记录都有建议，前 19 条 up，最后 1 条 down
    for (let k = 0; k < 20; k++) {
      const d = new Date(today.getTime() - 5 * 86400000);
      recs.push({
        date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 300,
        pointAdvice: { actionData: { direction: k < 19 ? 'up' : 'down' } },
      });
    }
    // 之后 4 天无建议（保证建议日天龄 ≥3 天）
    for (let i = 4; i >= 1; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      recs.push({ date: d.toISOString().slice(0, 10), scrapedAt: d, minPrice: 300 });
    }
    const sc = buildAdviceScorecard(recs);
    assert.equal(sc.totalAdviceDays, 1, '一天只算一条');
    assert.equal(sc.byDirection.down.total, 1, '取当日最后一条（down）');
    assert.equal(sc.byDirection.up.total, 0);
  });
});

describe('复盘命令（机器人）', () => {
  const BINDING = {
    hotelId: 'WYN1', hotelName: '全季测试店', chatid: 'C1', status: 'active', userId: 'u1',
  };
  const makeDeps = (over = {}) => ({
    findActiveByChatid: async () => BINDING,
    getAdviceScorecard: async () => ({
      hotelName: '全季测试店',
      windowDays: 30, totalAdviceDays: 7, reviewableDays: 7,
      hits: 3, hitRate: 43,
      byDirection: {
        up: { total: 3, hits: 0 }, down: { total: 3, hits: 3 },
        hold: { total: 1, hits: 0 }, hold_or_up: { total: 0, hits: 0 },
      },
      recentMisses: [{ date: '2026-10-08', direction: 'up', changePct: 0 }],
    }),
    ...over,
  });
  const FRAME = (content) => ({
    botId: 'b1', event: 'message.text',
    frame: { body: { chatid: 'C1', chattype: 'group', from: { userid: 'u1' }, text: { content } } },
  });
  const reply = async (cmd, deps) => {
    const out = await handleAibotCommand(FRAME(`@酒店助手 ${cmd}`), deps);
    assert.equal(out.kind, 'reply');
    return out.content;
  };

  it('「复盘」「建议复盘」都能识别为 advice_review 意图', () => {
    assert.equal(parseIntent('复盘').intent, 'advice_review');
    assert.equal(parseIntent('建议复盘').intent, 'advice_review');
  });

  it('复盘输出命中率 + 分方向统计 + 失误追溯', async () => {
    const text = await reply('复盘', makeDeps());
    assert.match(text, /复盘/);
    assert.match(text, /43%/);
    assert.match(text, /降价|down/, '应有分方向统计');
    assert.match(text, /提价/, '应有分方向统计');
  });

  it('数据缺失时给引导文案不崩', async () => {
    const text = await reply('复盘', makeDeps({
      getAdviceScorecard: async () => null,
    }));
    assert.match(text, /复盘|建议/, '缺数据给引导');
  });
});
