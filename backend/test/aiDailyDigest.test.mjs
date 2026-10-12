// 区级汇总日报（单聊 digest）：门控 + 汇总渲染 + 不调 LLM 的契约测试
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { generateUserDigest } from '../src/services/aiDailyReportService.mjs';

function stubDeps(over = {}) {
  const sent = [];
  return {
    sent,
    now: () => new Date('2026-10-04T07:00:00Z'), // 北京 15:00，过 08:00 门控
    findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'every' }),
    findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-1' }),
    countTodayPush: async () => 0,
    listMonitors: async () => ([
      // MonitorList 真实字段是 name（非 hotelName），桩必须与生产 schema 一致，防桩漂移掩盖 bug
      { userId: 'u1', hotelId: 'H1', name: '雅朵外滩店' },
      { userId: 'u1', hotelId: 'H2', name: '雅朵静安店' },
    ]),
    findLatestRecord: async (hotelId) => (hotelId === 'H1'
      ? { hotelId: 'H1', scrapedAt: new Date('2026-10-04T06:00:00Z'), minPrice: 380, soldOutRate: 0.2 }
      : null),
    sendAibotUserMsg: async (t, p) => { sent.push({ t, p }); return { ok: true }; },
    logOp: async () => {},
    ...over,
  };
}

describe('generateUserDigest 区级汇总日报', () => {
  it('08:00 前 → skipped before_8', async () => {
    const r = await generateUserDigest('u1', stubDeps({ now: () => new Date('2026-10-03T23:00:00Z') })); // 北京 10-04 07:00
    assert.equal(r.skipped, 'before_8');
  });

  it('当日已推 → skipped already_pushed', async () => {
    const r = await generateUserDigest('u1', stubDeps({ countTodayPush: async () => 1 }));
    assert.equal(r.skipped, 'already_pushed');
  });

  it('alerts_only → skipped', async () => {
    const r = await generateUserDigest('u1', stubDeps({
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'alerts_only' }),
    }));
    assert.equal(r.skipped, 'alerts_only');
  });

  it('无配对身份 → skipped no_identity', async () => {
    const r = await generateUserDigest('u1', stubDeps({ findActiveIdentity: async () => null }));
    assert.equal(r.skipped, 'no_identity');
  });

  it('正常路径：汇总推送 + 记录 logOp，且不调 LLM', async () => {
    let logged = null;
    const deps = stubDeps({ logOp: async (e) => { logged = e; } });
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.success, true);
    assert.equal(deps.sent.length, 1);
    assert.equal(deps.sent[0].t.userid, 'wecom-1');
    assert.match(deps.sent[0].p.content, /雅朵外滩店/);
    assert.match(deps.sent[0].p.content, /雅朵静安店/);
    assert.equal(logged.action, 'ai_daily_report.push', '门控查询与写入 action 必须一致，否则「当日一次」失效');
  });

  it('名下无门店 → skipped no_hotels', async () => {
    const r = await generateUserDigest('u1', stubDeps({ listMonitors: async () => [] }));
    assert.equal(r.skipped, 'no_hotels');
  });

  it('当日一次查询按 digest 哨兵维度隔离（不与单店日报冲突）', async () => {
    const queries = [];
    const deps = stubDeps({
      countTodayPush: async (userId, key, dayStart) => { queries.push({ userId, key, dayStart }); return 0; },
    });
    await generateUserDigest('u1', deps);
    assert.equal(queries.length, 1);
    assert.ok(String(queries[0].key).includes('__digest__'), 'key 应含 __digest__ 哨兵，与单店日报区分');
  });
});
