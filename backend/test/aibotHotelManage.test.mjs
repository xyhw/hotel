import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 企微二期 P0-3「添加/移除酒店」:catalog 登记 + 多轮状态机(搜索→序号→添加;
// 移除→二次确认) + 群内发起人身份铁律 + deps 契约。
// 铁律:群内添加到触发人名下;群内移除对象=绑定店且仅 owner 可发起;
//       序号/确认仅限发起人(identity.userId === 状态发起人);其余消息静默覆盖。
import {
  parseIntent,
  handleAibotCommand,
  handleSingleChat,
  __resetGroupSessionForTest,
  __resetSingleSessionForTest,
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

// 搜索结果行(provider 搜索口径,含 providerId/providerHotelId 等添加所需全字段)
const SEARCH_ROWS = [
  { providerId: 'huazhu', providerHotelId: 'HZ001', hotelId: 'huazhu:HZ001', name: '全季·郑州东站店', brand: '全季', city: '郑州', price: 320 },
  { providerId: 'huazhu', providerHotelId: 'HZ002', hotelId: 'huazhu:HZ002', name: '全季·郑州二七店', brand: '全季', city: '郑州', price: 280 },
];

// 多轮会话 Map 是模块级状态,跨用例会残留;每个用例前清零保证隔离
beforeEach(() => {
  __resetGroupSessionForTest();
  __resetSingleSessionForTest();
});

describe('hotel_add / hotel_remove 意图解析与 catalog 登记', () => {
  it('catalog 已登记 hotel_add(implemented + setting 组 + 核心别名)', () => {
    const it = getIntent('hotel_add');
    assert.ok(it, 'hotel_add 必须在 catalog.INTENTS 登记');
    assert.equal(it.implemented, true);
    assert.equal(it.group, 'setting');
    assert.ok(it.aliases.includes('添加酒店'));
    assert.ok(it.aliases.includes('加酒店'));
  });

  it('catalog 已登记 hotel_remove(implemented + setting 组 + 核心别名)', () => {
    const it = getIntent('hotel_remove');
    assert.ok(it, 'hotel_remove 必须在 catalog.INTENTS 登记');
    assert.equal(it.implemented, true);
    assert.equal(it.group, 'setting');
    assert.ok(it.aliases.includes('移除酒店'));
    assert.ok(it.aliases.includes('不要这家了'));
  });

  it('别名可解析:添加酒店/加酒店/认领酒店/添加门店', () => {
    assert.equal(parseIntent('添加酒店').intent, 'hotel_add');
    assert.equal(parseIntent('加酒店').intent, 'hotel_add');
    assert.equal(parseIntent('认领酒店').intent, 'hotel_add');
    assert.equal(parseIntent('添加门店').intent, 'hotel_add');
  });

  it('别名可解析:移除酒店/删除酒店/删酒店/不要这家了', () => {
    assert.equal(parseIntent('移除酒店').intent, 'hotel_remove');
    assert.equal(parseIntent('删除酒店').intent, 'hotel_remove');
    assert.equal(parseIntent('删酒店').intent, 'hotel_remove');
    assert.equal(parseIntent('不要这家了').intent, 'hotel_remove');
  });

  it('带参数形态可解析:「添加酒店 全季」仍命中 hotel_add', () => {
    assert.equal(parseIntent('添加酒店 全季').intent, 'hotel_add');
  });

  it('别名表只收已实现意图:两条新指令已进入 buildAliasMap', () => {
    const map = buildAliasMap();
    assert.equal(map.get('添加酒店'), 'hotel_add');
    assert.equal(map.get('移除酒店'), 'hotel_remove');
  });
});

describe('群聊:hotel_add 多轮(搜索→序号→添加到触发人账号)', () => {
  it('带词搜索:searchHotelRows 记触发人 userId,列表带序号与提示', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      searchHotelRows: async (userId, kw) => {
        assert.equal(userId, 'u9', '添加归属铁律:搜索/添加都记触发人,不记群绑定 owner');
        assert.equal(kw, '全季', '关键词从指令后剥离,「添加酒店 全季」→「全季」');
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 全季'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /搜索“全季”结果/);
    assert.match(out.content, /1\. 全季·郑州东站店/);
    assert.match(out.content, /2\. 全季·郑州二七店/);
    assert.match(out.content, /回复序号添加到你的账号/);
  });

  it('序号消费:第二条消息「2」→ addMonitorHotel 收到完整行与发起人 userId', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async (_botId, fromUserid) =>
        (fromUserid === 'user-1' ? { status: 'active', userId: 'u9' } : null),
      searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
      addMonitorHotel: async (userId, row) => {
        assert.equal(userId, 'u9', '序号消费仍记发起人');
        assert.equal(row.hotelId, 'huazhu:HZ002', '序号 2 = rows[1] 整行');
        return { ok: true, hotelName: row.name, competitorCount: 3 };
      },
    });
    const out1 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 全季'), deps);
    assert.match(out1.content, /搜索“全季”结果/);
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 2'), deps);
    assert.match(out2.content, /已添加「全季·郑州二七店」到你的账号/);
    assert.match(out2.content, /首次采集进行中/);
    assert.match(out2.content, /3 家周边竞对/);
  });

  it('触发人未配对 → 引导配对且不搜索', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => null,
      searchHotelRows: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 全季'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
    assert.ok(!/搜索/.test(out.content), '未配对不应返回搜索结果');
  });

  it('无关键词 → searchHotelRows 收到空串 → missing_keyword 格式提示', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      searchHotelRows: async (userId, kw) => {
        assert.equal(kw, '', '无词时传空串,由 deps 门拦');
        return { ok: false, error: 'missing_keyword' };
      },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /请带上品牌或店名关键词/);
  });

  it('搜索无结果 → no_result 文案,不进入待选态', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      searchHotelRows: async () => ({ ok: false, error: 'no_result', keyword: '亚朵', city: '郑州' }),
      addMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 亚朵'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /未搜到“亚朵”/);
    // 紧接着的「1」不应命中待选态(无结果不进列表),按普通文本解析
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1', 'user-1'), deps);
    assert.ok(!/已添加/.test(out2.content), '无结果后序号不应触发添加');
  });

  it('其他成员代发序号 → 拒绝(仅发起人可选择)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async (_botId, fromUserid) =>
        (fromUserid === 'user-1' ? { status: 'active', userId: 'u9' } : { status: 'active', userId: 'u77' }),
      searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
      addMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 全季', 'user-1'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 2', 'user-2'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /仅发起人可选择序号/);
  });

  it('限数门:addMonitorHotel 返回 limit → 升级引导', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
      addMonitorHotel: async () => ({ ok: false, error: 'limit', hotelLimit: 3, planCode: 'free' }),
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 全季'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1'), deps);
    assert.match(out.content, /最多监控 3 家酒店/);
    assert.match(out.content, /升级套餐/);
  });

  it('查重:duplicate → 已在监控列表文案', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
      addMonitorHotel: async () => ({ ok: false, error: 'duplicate', hotelName: '全季·郑州东站店' }),
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加酒店 全季'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1'), deps);
    assert.match(out.content, /已在你的监控列表中/);
  });
});

describe('群聊:hotel_remove(owner 门 + 二次确认 + 发起人校验)', () => {
  it('owner 发起 → 直接进二次确认(待确认文案)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      removeMonitorHotel: async () => { throw new Error('发起阶段不应执行移除'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /确认移除「汉庭·郑州测试店」/);
    assert.match(out.content, /回复「确认」执行移除/);
  });

  it('非 owner(已配对但非绑定 owner)→ 仅店主人可操作', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u9' }),
      removeMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /仅店主人可移除本群绑定门店/);
  });

  it('触发人未配对 → 引导配对', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => null,
      removeMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
  });

  it('owner「确认」→ 执行 removeMonitorHotel(owner userId + 绑定店)+ 回执含群绑定提示', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      removeMonitorHotel: async (userId, hotelId) => {
        assert.equal(userId, 'u1', '执行归属=pendingAction.userId(owner)');
        assert.equal(hotelId, 'WYN123', '移除对象=群绑定店');
        return { ok: true, hotelName: '汉庭·郑州测试店', hadCompetitors: true };
      },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /已移除「汉庭·郑州测试店」/);
    assert.match(out.content, /绑定不会自动解绑/, '群内回执须提示群绑定保留');
  });

  it('他人发「确认」→ 拒绝且不执行,状态保留给发起人', async () => {
    let removed = null;
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async (_botId, fromUserid) =>
        (fromUserid === 'user-1' ? { status: 'active', userId: 'u1' } : { status: 'active', userId: 'u77' }),
      removeMonitorHotel: async (userId, hotelId) => {
        removed = { userId, hotelId };
        return { ok: true, hotelName: '汉庭·郑州测试店', hadCompetitors: true };
      },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店', 'user-1'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认', 'user-2'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /仅操作发起人可确认/);
    assert.equal(removed, null, '他人确认不应执行移除');
    // 发起人仍可确认
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认', 'user-1'), deps);
    assert.match(out2.content, /已移除「汉庭·郑州测试店」/);
    assert.equal(removed?.userId, 'u1', '执行归属=发起人(owner)');
  });

  it('「取消」→ 已取消且不执行移除', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      removeMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 取消'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /已取消，未做任何改动/);
    // 取消后「确认」不再执行(状态已清),按普通文本解析
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认'), deps);
    assert.ok(!/已移除/.test(out2.content), '取消后确认不应执行移除');
  });

  it('待确认期间发其他指令 → 静默覆盖(状态不再悬挂)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getTodayPrice: async () => ({ minPrice: 280, rooms: [{ name: '标间', minPrice: 280 }] }),
      removeMonitorHotel: async () => { throw new Error('覆盖后不应执行移除'); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除酒店'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 价格'), deps);
    assert.match(out.content, /280/, '中间消息应正常走指令解析');
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认'), deps);
    assert.ok(!/已移除/.test(out2.content), '被覆盖后确认不应执行移除');
  });
});

describe('单聊:hotel_add / hotel_remove 多轮', () => {
  it('hotel_add 带词 → 搜索(记本人) → 序号 → 添加成功', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      searchHotelRows: async (userId, kw) => {
        assert.equal(userId, 'u1', '单聊搜索记本人');
        assert.equal(kw, '全季');
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
      addMonitorHotel: async (userId, row) => {
        assert.equal(userId, 'u1');
        assert.equal(row.hotelId, 'huazhu:HZ001', '序号 1 = rows[0]');
        return { ok: true, hotelName: row.name, competitorCount: 0 };
      },
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('添加酒店 全季'), deps);
    assert.match(out1.content, /搜索“全季”结果/);
    const out2 = await handleSingleChat(FRAME_SINGLE('1'), deps);
    assert.match(out2.content, /已添加「全季·郑州东站店」到你的账号/);
  });

  it('hotel_remove 多店 → 列名下店 → 序号 → 确认文案 → 确认执行', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [
        { hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' },
        { hotelId: 'WYN456', hotelName: '汉庭·开封店' },
      ],
      removeMonitorHotel: async (userId, hotelId) => {
        assert.equal(userId, 'u1', '单聊移除记本人');
        assert.equal(hotelId, 'WYN456', '序号 2 = 名下列表第 2 家');
        return { ok: true, hotelName: '汉庭·开封店', hadCompetitors: false };
      },
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('移除酒店'), deps);
    assert.match(out1.content, /选择要移除的门店/);
    assert.match(out1.content, /2\. 汉庭·开封店/);
    const out2 = await handleSingleChat(FRAME_SINGLE('2'), deps);
    assert.match(out2.content, /确认移除「汉庭·开封店」/);
    const out3 = await handleSingleChat(FRAME_SINGLE('确认'), deps);
    assert.match(out3.content, /已移除「汉庭·开封店」/);
  });

  it('hotel_remove 单店 → 跳过列表直接进确认', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      removeMonitorHotel: async () => ({ ok: true, hotelName: '汉庭·郑州测试店', hadCompetitors: false }),
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('移除酒店'), deps);
    assert.match(out1.content, /确认移除「汉庭·郑州测试店」/);
    const out2 = await handleSingleChat(FRAME_SINGLE('确认'), deps);
    assert.match(out2.content, /已移除「汉庭·郑州测试店」/);
  });

  it('单聊「取消」→ 已取消', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      removeMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    await handleSingleChat(FRAME_SINGLE('移除酒店'), deps);
    const out = await handleSingleChat(FRAME_SINGLE('取消'), deps);
    assert.match(out.content, /已取消，未做任何改动/);
  });

  it('单聊 hotel_remove 序号越界 → 提示范围', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [
        { hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' },
        { hotelId: 'WYN456', hotelName: '汉庭·开封店' },
      ],
      removeMonitorHotel: async () => { throw new Error('越界不应执行移除'); },
    });
    await handleSingleChat(FRAME_SINGLE('移除酒店'), deps);
    const out = await handleSingleChat(FRAME_SINGLE('9'), deps);
    assert.match(out.content, /序号超出范围（共 2 项）/);
  });

  it('单聊名下无店 → 引导', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [],
      removeMonitorHotel: async () => { throw new Error('不应被调用'); },
    });
    const out = await handleSingleChat(FRAME_SINGLE('移除酒店'), deps);
    assert.match(out.content, /你还没有监控中的门店/);
  });
});

describe('deps 契约:daemon 须提供三个操作依赖', () => {
  it('buildDbDepsFromModels(stub models) 下 searchHotelRows/addMonitorHotel/removeMonitorHotel 存在且为函数', async () => {
    const models = {
      User: {
        findById: async (id) => ({ _id: id, plan: 'free', hotelLimit: 5, monitorNotify: 'daily' }),
      },
      MonitorList: {
        findOne: async () => ({ lean: async () => null }),
        findOneAndUpdate: async () => ({}),
        findOneAndDelete: async () => null,
        countDocuments: async () => 0,
        find: () => ({ sort: () => ({ lean: async () => [] }) }),
      },
      OperationLog: { create: async () => ({}) },
    };
    const deps = await buildDbDepsFromModels(models);
    assert.equal(typeof deps.searchHotelRows, 'function', 'searchHotelRows 必须在 daemon deps 中');
    assert.equal(typeof deps.addMonitorHotel, 'function', 'addMonitorHotel 必须在 daemon deps 中');
    assert.equal(typeof deps.removeMonitorHotel, 'function', 'removeMonitorHotel 必须在 daemon deps 中');
  });

  it('searchHotelRows 契约:空关键词返回 missing_keyword', async () => {
    const models = {
      User: { findById: async (id) => ({ _id: id, plan: 'free', hotelLimit: 5 }) },
      MonitorList: {
        findOne: async () => ({ lean: async () => null }),
        find: () => ({ sort: () => ({ lean: async () => [] }) }),
      },
      OperationLog: { create: async () => ({}) },
    };
    const deps = await buildDbDepsFromModels(models);
    const r = await deps.searchHotelRows('u1', '');
    assert.equal(r.ok, false);
    assert.equal(r.error, 'missing_keyword');
  });

  it('removeMonitorHotel 契约:查无记录返回 not_found', async () => {
    const models = {
      User: { findById: async (id) => ({ _id: id, plan: 'free', hotelLimit: 5 }) },
      MonitorList: {
        findOneAndDelete: async () => null,
        findOne: async () => ({ lean: async () => null }),
      },
      OperationLog: { create: async () => ({}) },
    };
    const deps = await buildDbDepsFromModels(models);
    const r = await deps.removeMonitorHotel('u1', 'NOT-EXIST');
    assert.equal(r.ok, false);
    assert.equal(r.error, 'not_found');
  });
});

describe('deps 契约:②-a 加监控 cityCode 城市名兜底解析', () => {
  // 哨兵在 upsert 后截断：捕获落库 payload 后抛错，addMonitorHotel 顶层无 try/catch 会原样拋出，
  // 断言同时验证「确实走到 upsert」与「payload 内容」，且不进入 fire-and-forget 首采（无 DB 会卡缓冲）。
  const STOP = new Error('STOP_AFTER_UPSERT');
  function makeModels(upserts) {
    return {
      User: { findById: async (id) => ({ _id: id, plan: 'free', username: 'u' }) },
      MonitorList: {
        findOne: () => ({ lean: async () => null }),
        countDocuments: async () => 0,
        findOneAndUpdate: async (_q, payload) => {
          upserts.push(payload);
          throw STOP;
        },
      },
      OperationLog: { create: async () => ({}) },
    };
  }

  it('行未带 cityCode → 按城市名兜底解析并落库（携程联想行场景）', async () => {
    const upserts = [];
    const deps = buildDbDepsFromModels(makeModels(upserts), {
      resolveCityCode: async (city) => (city === '上海' ? 'AR01' : ''),
      getUserEntitlements: async () => ({ hotelLimit: 5, competitorLimit: 3 }),
    });
    await assert.rejects(
      deps.addMonitorHotel('u1', {
        name: '全季上海人民广场店', brand: '全季',
        providerId: 'jinjiang', providerHotelId: '123', hotelId: 'jj:123',
        city: '上海', cityCode: '',
      }),
      STOP,
    );
    assert.equal(upserts.length, 1);
    assert.equal(upserts[0].cityCode, 'AR01', 'upsert payload 须携带兜底解析出的锦江城市码');
  });

  it('行自带 cityCode → 原样保留，不触发兜底解析', async () => {
    const upserts = [];
    const deps = buildDbDepsFromModels(makeModels(upserts), {
      resolveCityCode: async () => { throw new Error('兜底不应被调用'); },
      getUserEntitlements: async () => ({ hotelLimit: 5, competitorLimit: 3 }),
    });
    await assert.rejects(
      deps.addMonitorHotel('u1', {
        name: '全季上海人民广场店', brand: '全季',
        providerId: 'jinjiang', providerHotelId: '123', hotelId: 'jj:123',
        city: '上海', cityCode: 'KEEP',
      }),
      STOP,
    );
    assert.equal(upserts[0].cityCode, 'KEEP');
  });
});

// 添加酒店后竞对闭环（2026-10-25 飞书单聊实测反馈）：
// 锦江/华住店（有坐标）添加时已自动圈默认竞对；携程店添加时无坐标 → 自动圈空，
// 首采回写坐标的当下应自动补圈（persistSuccessfulScrape），回执按 providerId 分流引导。
describe('添加后竞对闭环（回执分流 + 自动补圈契约）', () => {
  it('fmtHotelAddResult：ctrip 无竞对 → 预告首采后自动匹配（不再沉默）', async () => {
    const { fmtHotelAddResult } = await import('../src/aibot/commandRouter.mjs');
    const out = fmtHotelAddResult({ ok: true, hotelName: '喜鹊倾城酒店', providerId: 'ctrip', competitorCount: 0 });
    assert.match(out, /已添加「喜鹊倾城酒店」/);
    assert.match(out, /首次采集完成后自动匹配周边竞对/, 'ctrip 无竞对时须预告自动补圈');
    assert.doesNotMatch(out, /已自动匹配/, '无竞对时不得显示已匹配文案');
  });

  it('fmtHotelAddResult：有竞对 → 守存「已自动匹配 N 家」文案', async () => {
    const { fmtHotelAddResult } = await import('../src/aibot/commandRouter.mjs');
    const out = fmtHotelAddResult({ ok: true, hotelName: '全季·郑州东站店', providerId: 'huazhu', competitorCount: 3 });
    assert.match(out, /已自动匹配 3 家周边竞对/);
  });

  it('fmtHotelAddResult：非 ctrip 无竞对 → 引导 App 手动圈选', async () => {
    const { fmtHotelAddResult } = await import('../src/aibot/commandRouter.mjs');
    const out = fmtHotelAddResult({ ok: true, hotelName: '全季·郑州东站店', providerId: 'huazhu', competitorCount: 0 });
    assert.match(out, /App 竞争圈页手动圈选/);
    assert.doesNotMatch(out, /已自动匹配/);
  });

  it('daemon.addMonitorHotel 返回 providerId（供回执分流）', () => {
    const src = readFileSync(new URL('../src/aibot/daemon.mjs', import.meta.url), 'utf8');
    const m = /addMonitorHotel:[\s\S]*?return \{ ok: true, hotelName: item\.name, hotelId: item\.hotelId[^}]*\};/.exec(src);
    assert.ok(m, 'addMonitorHotel 成功 return 实体存在');
    assert.match(m[0], /providerId: ctx\.providerId/, '返回须携带 providerId 供回执分流');
  });

  it('persistSuccessfulScrape：首采带回坐标且配置圈为空时自动补圈（永不覆盖手动设置）', () => {
    const src = readFileSync(new URL('../src/services/scrapeService.mjs', import.meta.url), 'utf8');
    assert.ok(src.includes('competitor-auto-backfill'), '须有自动补圈块');
    assert.ok(/competitorHotels \|\| \[\]\)\.length/.test(src), '守卫须判「配置圈为空」，已手动设置永不覆盖');
    assert.match(src, /searchNearbyCrossBrand\(\{[\s\S]{0,600}?radiusKm: 10/, '补圈走跨品牌 geo 检索（同 addMonitorHotel 默认圈口径）');
    assert.ok(/normalizeCompetitorRows\(candidates, nearbyLimit\)/.test(src), '补圈须受套餐 competitorLimit 截断');
  });
});
