import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// 企微二期 P0-2「立即采集」:catalog 登记 + 群/单聊路由 + 配额口径 + 60 秒防重 + deps 契约。
// 铁律:群内配额记触发人(identity),采集对象=群当前门店;单聊=会话选中店/第一家;
//       防重按 userId 全局生效(群/单聊统一);只有触发成功才占冷却位。
import {
  parseIntent,
  handleAibotCommand,
  handleSingleChat,
  __resetScrapeNowCooldownForTest,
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
    triggerScrapeNow: async () => null,
    now: () => new Date('2026-10-09T12:00:00Z'),
    ...overrides,
  };
}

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

// 防重 Map 是模块级状态,跨用例会残留;每个用例前清零保证隔离
beforeEach(() => __resetScrapeNowCooldownForTest());

describe('scrape_now 意图解析与 catalog 登记', () => {
  it('catalog 已登记 scrape_now(implemented + setting 组)', () => {
    const it = getIntent('scrape_now');
    assert.ok(it, 'scrape_now 必须在 catalog.INTENTS 登记');
    assert.equal(it.implemented, true);
    assert.equal(it.group, 'setting');
    assert.ok(it.aliases.includes('采集'));
    assert.ok(it.aliases.includes('更新数据'));
  });

  it('别名可解析:采集/立即采集/采一下/更新数据/刷新数据', () => {
    assert.equal(parseIntent('采集').intent, 'scrape_now');
    assert.equal(parseIntent('立即采集').intent, 'scrape_now');
    assert.equal(parseIntent('采一下').intent, 'scrape_now');
    assert.equal(parseIntent('更新数据').intent, 'scrape_now');
    assert.equal(parseIntent('刷新数据').intent, 'scrape_now');
  });

  it('别名表只收已实现意图:scrape_now 已进入 buildAliasMap', () => {
    const map = buildAliasMap();
    assert.equal(map.get('采集'), 'scrape_now');
  });
});

describe('群聊:立即采集(配额记触发人)', () => {
  it('触发人已配对 → 采集群当前店、配额记触发人、回执带剩余', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      triggerScrapeNow: async (userId, hotelId) => {
        assert.equal(userId, 'u9', '配额归属铁律:记触发人,不记群绑定 owner(u1)');
        assert.equal(hotelId, 'WYN123', '采集对象=群当前门店');
        return { ok: true, hotelName: '汉庭·郑州测试店', remaining: 3, limit: 5 };
      },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /已触发采集：汉庭·郑州测试店/);
    assert.match(out.content, /今日剩余立即采集：3\/5 次/);
  });

  it('触发人未配对 → 引导配对且不触发采集', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => null,
      triggerScrapeNow: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
    assert.ok(!/已触发采集/.test(out.content), '未配对不应触发采集');
  });

  it('群未激活 → 引导绑定', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => null,
      triggerScrapeNow: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /绑定/);
  });

  it('配额耗尽 → 拒绝并按档位给升级引导(free)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      triggerScrapeNow: async () => ({
        ok: false, error: 'quota_exhausted', planCode: 'free', limit: 5, used: 5,
      }),
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /今日立即采集次数已用完（5 次\/日）/);
    assert.match(out.content, /升级专业版/);
    assert.ok(!/已触发采集/.test(out.content));
  });

  it('配额耗尽不占冷却位:紧接着可再次触发(若配额恢复)', async () => {
    // 用「时间过了 61 秒」的 now 模拟两次不同请求,排除防重干扰后验证失败不 mark
    let clock = new Date('2026-10-09T12:00:00Z').getTime();
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      triggerScrapeNow: async () => ({
        ok: false, error: 'quota_exhausted', planCode: 'free', limit: 5, used: 5,
      }),
      now: () => new Date((clock += 61_000)),
    });
    const out1 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    // 两次都应到达 triggerScrapeNow(而非被冷却拦截),返回配额文案
    assert.match(out1.content, /已用完/);
    assert.match(out2.content, /已用完/, '失败不应占冷却位,第二次不应被防重拦截');
  });

  it('60 秒防重:同触发人连续两次,第二次被拦', async () => {
    let calls = 0;
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      triggerScrapeNow: async () => {
        calls += 1;
        return { ok: true, hotelName: '汉庭·郑州测试店', remaining: 3, limit: 5 };
      },
    });
    // deps.now 固定时间 → 第二次必然落在 60 秒窗口内
    const out1 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    assert.equal(calls, 1, '第二次应被防重拦截,triggerScrapeNow 只被调一次');
    assert.match(out1.content, /已触发采集/);
    assert.match(out2.content, /刚触发过采集，请 1 分钟后再试/);
  });

  it('防重按 userId 隔离:另一人不被误伤', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async (botId, wecomUserid) =>
        ({ status: 'active', userId: wecomUserid === 'user-A' ? 'uA' : 'uB' }),
      triggerScrapeNow: async () => ({ ok: true, hotelName: '汉庭·郑州测试店', remaining: 3, limit: 5 }),
    });
    const outA = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集', 'user-A'), deps);
    const outB = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集', 'user-B'), deps);
    assert.match(outA.content, /已触发采集/);
    assert.match(outB.content, /已触发采集/, 'uA 的冷却不应拦截 uB');
  });
});

describe('单聊:立即采集', () => {
  it('已配对 → 采集第一家店(无会话选中时),回执带剩余', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      triggerScrapeNow: async (userId, hotelId) => {
        assert.equal(userId, 'u1');
        assert.equal(hotelId, 'WYN123');
        return { ok: true, hotelName: '汉庭·郑州测试店', remaining: 4, limit: 5 };
      },
    });
    const out = await handleSingleChat(FRAME_SINGLE('采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /已触发采集：汉庭·郑州测试店/);
    assert.match(out.content, /今日剩余立即采集：4\/5 次/);
  });

  it('「2 采集」下钻 → 采集会话列表第 2 家', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listAllHotelsOverview: async () => [
        { hotelId: 'H1', hotelName: '店一', minPrice: 100, alertCount: 0 },
        { hotelId: 'H2', hotelName: '店二', minPrice: 200, alertCount: 0 },
      ],
      listUserHotels: async () => [
        { hotelId: 'H1', hotelName: '店一' },
        { hotelId: 'H2', hotelName: '店二' },
      ],
      triggerScrapeNow: async (userId, hotelId) => {
        assert.equal(hotelId, 'H2', '下钻应采集序号 2 对应门店');
        return { ok: true, hotelName: '店二', remaining: 4, limit: 5 };
      },
    });
    // 先「全部门店」建立会话列表,再「2 采集」下钻
    await handleSingleChat(FRAME_SINGLE('全部门店'), deps);
    const out = await handleSingleChat(FRAME_SINGLE('2 采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /已触发采集：店二/);
  });

  it('群内 mark 后单聊同账号立即被防重拦(跨入口统一)', async () => {
    let calls = 0;
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      triggerScrapeNow: async () => {
        calls += 1;
        return { ok: true, hotelName: '汉庭·郑州测试店', remaining: 3, limit: 5 };
      },
    });
    const outGroup = await handleAibotCommand(FRAME_GROUP('@HotelRadar 采集'), deps);
    const outSingle = await handleSingleChat(FRAME_SINGLE('采集'), deps);
    assert.match(outGroup.content, /已触发采集/);
    assert.equal(calls, 1);
    assert.match(outSingle.content, /刚触发过采集，请 1 分钟后再试/, '同账号跨入口防重应生效');
  });

  it('名下无监控店 → 引导先在 App 添加', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [],
      triggerScrapeNow: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleSingleChat(FRAME_SINGLE('采集'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /还没有监控中的门店/);
  });
});

describe('deps 契约:buildDbDepsFromModels 暴露 triggerScrapeNow', () => {
  it('注入 models 后暴露 triggerScrapeNow,缺用户/门店时分层兜底', async () => {
    const stubModels = {
      Alert: { find: async () => [] },
      ScrapeRecord: { findOne: async () => null },
      MonitorList: {
        countDocuments: async () => 1,
        find: async () => [],
        findOne: () => ({ lean: async () => null }),
      },
      AibotBot: { findOne: async () => null },
      AibotBinding: { findOne: async () => null },
      AibotIdentity: { findOne: async () => null },
      User: { findById: async () => null },
      OperationLog: { countDocuments: async () => 0 },
    };
    const deps = buildDbDepsFromModels(stubModels);
    assert.equal(typeof deps.triggerScrapeNow, 'function');
    // User 查不到 → user_not_found
    assert.deepEqual(await deps.triggerScrapeNow('u1', 'WYN123'), { ok: false, error: 'user_not_found' });
    // User 有但门店不在监控 → hotel_not_found(不触 entitlements 真模块)
    const models2 = {
      ...stubModels,
      User: { findById: async () => ({ _id: 'u1', openid: 'o1' }) },
    };
    const deps2 = buildDbDepsFromModels(models2);
    assert.deepEqual(await deps2.triggerScrapeNow('u1', 'WYN123'), { ok: false, error: 'hotel_not_found' });
  });
});
