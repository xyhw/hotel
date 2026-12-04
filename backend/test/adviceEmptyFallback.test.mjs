// 空建议修复守护（2026-11-07）：竞对快照记录不再让用户看到空 AI 建议
//
// 根因（2026-11-07 体检定案）：凯里亚德等店双重身份——既是自己的主店（主采轮正常生成建议），
//   又是别人的竞对店（竞采轮 upsert 落库，$setOnInsert 无 pointAdvice → schema 默认全空壳）。
//   H5 monitor detail 读 latest record，撞上竞对快照就显示空建议。
// 修复两件套：
//   W1 写侧标记：竞对 upsert 的 $setOnInsert 带 snapshotSource='competitor-snapshot'（schema 新字段）
//   R1 读层回退：selected 的 pointAdvice.summary 为空时，回退同批记录里最近一条有内容的建议
//      （价格/房型等数据仍用 selected 最新值，只有建议文案回退）
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { pickPointAdviceWithFallback } from '../src/services/adviceCore.mjs';

describe('W1 写侧标记：竞对快照 snapshotSource', () => {
  const src = readFileSync(new URL('../src/services/scrapeService.mjs', import.meta.url), 'utf8');

  it('竞对 upsert 的 $setOnInsert 带 snapshotSource=competitor-snapshot', () => {
    // 定位竞对落库 upsert 块（含「🏪 竞对落库」日志的 try 块）
    const idx = src.indexOf('竞对落库（同日 upsert）');
    assert.ok(idx > 0, '竞对落库注释应存在');
    const block = src.slice(idx, idx + 1600);
    assert.match(block, /\$setOnInsert[\s\S]*?snapshotSource/, '$setOnInsert 应带 snapshotSource');
    assert.match(block, /competitor-snapshot/, '标记值应为 competitor-snapshot');
  });

  it('ScrapeRecord schema 声明 snapshotSource 字段', () => {
    const schemaSrc = readFileSync(new URL('../src/models/ScrapeRecord.mjs', import.meta.url), 'utf8');
    assert.match(schemaSrc, /snapshotSource:\s*\{\s*type:\s*String/, 'schema 应有 snapshotSource 字段');
  });
});

describe('R1 读层回退 pickPointAdviceWithFallback（纯逻辑）', () => {
  const good = (text) => ({ summary: text || '近 7 天均价 ¥245。今日 ¥256。', trend: '稳', inventory: '正常', action: '维持', generatedAt: new Date('2026-11-07T08:41:00Z') });
  const empty = { summary: '', trend: '', inventory: '', action: '', generatedAt: null };

  it('selected 建议有内容 → 原样返回，不回退', () => {
    const records = [
      { scrapedAt: new Date('2026-11-07T08:41:00Z'), pointAdvice: good('最新') },
    ];
    const r = pickPointAdviceWithFallback(records, records[0]);
    assert.equal(r.advice.summary, '最新');
    assert.equal(r.fallbackFrom, null);
  });

  it('selected 是竞对空壳 → 回退同批最近一条有内容的建议', () => {
    const records = [
      { scrapedAt: new Date('2026-11-07T08:41:00Z'), pointAdvice: empty },            // 竞对快照（最新）
      { scrapedAt: new Date('2026-11-07T08:40:00Z'), pointAdvice: good('主采 08:40') },
      { scrapedAt: new Date('2026-11-07T07:30:00Z'), pointAdvice: good('主采 07:30') },
    ];
    const r = pickPointAdviceWithFallback(records, records[0]);
    assert.equal(r.advice.summary, '主采 08:40', '取最近一条有内容的');
    assert.ok(r.fallbackFrom, '标注回退来源时间');
  });

  it('全部都空（无历史建议）→ 返回空对象兜底，不抛错', () => {
    const records = [
      { scrapedAt: new Date('2026-11-07T08:41:00Z'), pointAdvice: empty },
    ];
    const r = pickPointAdviceWithFallback(records, records[0]);
    assert.equal(r.advice.summary, '');
    assert.equal(r.fallbackFrom, null);
  });

  it('selected 为 null → 兜底空对象', () => {
    const r = pickPointAdviceWithFallback([], null);
    assert.equal(r.advice.summary, '');
  });

  it('pointAdvice 缺失字段（undefined）与空字符串同样触发回退', () => {
    const records = [
      { scrapedAt: new Date('2026-11-07T08:41:00Z'), pointAdvice: { summary: '', trend: undefined } },
      { scrapedAt: new Date('2026-11-07T08:00:00Z'), pointAdvice: good('上一条') },
    ];
    const r = pickPointAdviceWithFallback(records, records[0]);
    assert.equal(r.advice.summary, '上一条');
  });
});
