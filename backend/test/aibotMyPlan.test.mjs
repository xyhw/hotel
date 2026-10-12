import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// 企微二期 P0-1「我的套餐」:catalog 登记 + 群/单聊路由 + deps 契约。
// 覆盖:单聊直查、群内配对后查、群内未配对引导、free 档升级提示、
//       数据缺失兜底、getMyPlan deps 暴露(buildDbDepsFromModels)。
import {
  parseIntent,
  handleAibotCommand,
  handleSingleChat,
} from '../src/aibot/commandRouter.mjs';
import { getIntent, buildAliasMap } from '../src/aibot/catalog.mjs';
import { buildDbDepsFromModels } from '../src/aibot/daemon.mjs';

// ---- 依赖注入桩 ----
function makeDeps(overrides = {}) {
  return {
    findPendingByCode: async () => null,
    findActiveByChatid: async () => null,
    getTodayPrice: async () => null,
    getCompetitorCompare: async () => null,
    getRecentAlerts: async () => [],
    findIdentity: async () => null,
    getMyPlan: async () => null,
    now: () => new Date('2026-10-09T12:00:00Z'),
    ...overrides,
  };
}

const PLAN_STUB = {
  planName: '免费版',
  planCode: 'free',
  planExpiry: null,
  hotelLimit: 1,
  hotelCount: 1,
  instantScrapeDailyLimit: 5,
  instantScrapeUsed: 2,
  aiAdviceMonthlyLimit: 5,
  aiAdviceUsed: 1,
  competitorLimit: 3,
};

const FRAME_GROUP = (content, fromUserid = 'user-1') => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: {
      msgid: 'm1',
      chatid: 'CHAT-1',
      chattype: 'group',
      from: { userid: fromUserid },
      msgtype: 'text',
      text: { content },
    },
    headers: { req_id: 'req-1' },
  },
});

const FRAME_SINGLE = (content, fromUserid = 'wecom-1') => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: {
      msgid: 'm1',
      chattype: 'single',
      from: { userid: fromUserid },
      msgtype: 'text',
      text: { content },
    },
    headers: { req_id: 'req-1' },
  },
});

const BINDING = {
  hotelId: 'WYN123',
  hotelName: '汉庭·郑州测试店',
  chatid: 'CHAT-1',
  status: 'active',
  userId: 'u1',
};

describe('my_plan 意图解析与 catalog 登记', () => {
  it('catalog 已登记 my_plan(implemented + setting 组)', () => {
    const it = getIntent('my_plan');
    assert.ok(it, 'my_plan 必须在 catalog.INTENTS 登记');
    assert.equal(it.implemented, true);
    assert.equal(it.group, 'setting');
    assert.ok(it.aliases.includes('套餐'));
    assert.ok(it.aliases.includes('配额'));
  });

  it('别名可解析:我的套餐/套餐/配额/额度', () => {
    assert.equal(parseIntent('我的套餐').intent, 'my_plan');
    assert.equal(parseIntent('套餐').intent, 'my_plan');
    assert.equal(parseIntent('配额').intent, 'my_plan');
    assert.equal(parseIntent('额度').intent, 'my_plan');
  });

  it('别名表只收已实现意图:my_plan 已进入 buildAliasMap', () => {
    const map = buildAliasMap();
    assert.equal(map.get('套餐'), 'my_plan');
  });
});

describe('单聊:套餐查询', () => {
  it('已配对 → 返回档位与配额剩余', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMyPlan: async (userId) => {
        assert.equal(userId, 'u1');
        return PLAN_STUB;
      },
    });
    const out = await handleSingleChat(FRAME_SINGLE('我的套餐'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /我的套餐/);
    assert.match(out.content, /免费版/);
    assert.match(out.content, /监控酒店：1\/1/);
    // 今日剩 3(5-2)
    assert.match(out.content, /立即采集：今日剩 3/);
    assert.match(out.content, /AI 建议：本月剩 4/);
    assert.match(out.content, /竞对名额：每店 3 家/);
    assert.match(out.content, /升级专业版/);
  });

  it('pro 档有到期日 → 显示有效期且无升级文案', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMyPlan: async () => ({
        ...PLAN_STUB,
        planName: '专业版',
        planCode: 'pro',
        planExpiry: '2027-10-08T00:00:00.000Z',
        hotelLimit: 3,
        hotelCount: 2,
        instantScrapeDailyLimit: 50,
        instantScrapeUsed: 10,
        aiAdviceMonthlyLimit: 150,
        aiAdviceUsed: 20,
        competitorLimit: 5,
      }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('套餐'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /专业版（有效期至 2027-10-08）/);
    assert.ok(!/升级专业版/.test(out.content), '非 free 档不应出现升级引导');
  });

  it('getMyPlan 返回 null → 兜底文案', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMyPlan: async () => null,
    });
    const out = await handleSingleChat(FRAME_SINGLE('套餐'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /暂无套餐信息/);
  });
});

describe('群聊:套餐查询(身份判定)', () => {
  it('触发人已配对 → 查触发人套餐', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async (botId, wecomUserid) => {
        assert.equal(botId, 'bot-1');
        assert.equal(wecomUserid, 'user-1');
        return { status: 'active', userId: 'u9' };
      },
      getMyPlan: async (userId) => {
        // 配额归属铁律:记触发人,不记群绑定 owner
        assert.equal(userId, 'u9');
        return PLAN_STUB;
      },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 套餐'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /免费版/);
  });

  it('触发人未配对 → 引导单聊配对', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => null,
      getMyPlan: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 我的套餐'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
    assert.ok(!/免费版/.test(out.content), '未配对不应泄出任何套餐数据');
  });

  it('群未激活 → 引导绑定(不触发 getMyPlan)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => null,
      getMyPlan: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 套餐'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /绑定/);
  });
});

describe('deps 契约:buildDbDepsFromModels 暴露 getMyPlan', () => {
  it('注入 OperationLog/User/MonitorList 后暴露 getMyPlan', async () => {
    const stubModels = {
      Alert: { find: async () => [] },
      ScrapeRecord: { findOne: async () => null },
      MonitorList: { countDocuments: async () => 1, find: async () => [] },
      AibotBot: { findOne: async () => null },
      AibotBinding: { findOne: async () => null },
      AibotIdentity: { findOne: async () => null },
      User: { findById: () => ({ lean: async () => null }) },
      OperationLog: { countDocuments: async () => 0 },
    };
    const deps = buildDbDepsFromModels(stubModels);
    assert.equal(typeof deps.getMyPlan, 'function');
    // User 查不到时返回 null(不抛错)
    assert.equal(await deps.getMyPlan('u1'), null);
  });
});
