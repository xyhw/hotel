import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// 企微二期 P0-4「添加/移除竞对」:competitorGuard 四道门 + catalog 登记 + 多轮状态机
// (搜索→序号→加入;列表→序号→二次确认→写剩余集) + 群内 owner 铁律 + deps 契约。
// 铁律:群内操作对象=绑定店的配置圈(MonitorList.competitorHotels,与「竞对」比价视图的
//       nearby 快照是两回事);仅绑定 owner 可发起;序号/确认仅限发起人;
//       冷却对增删同样生效(任一变更算一次调整);整体覆盖式写入同 H5 PUT。
import {
  parseIntent,
  handleAibotCommand,
  handleSingleChat,
  __resetGroupSessionForTest,
  __resetSingleSessionForTest,
} from '../src/aibot/commandRouter.mjs';
import { getIntent, buildAliasMap } from '../src/aibot/catalog.mjs';
import { buildDbDepsFromModels } from '../src/aibot/daemon.mjs';
import { validateCompetitorChange } from '../src/services/competitorGuard.mjs';

const DAY_MS = 86400000;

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

// 现圈配置行(2/3 家,provider 字段齐全——直接可作整体写入的 incomingRows)
const CIRCLE_ROWS = [
  { idx: 1, hotelId: 'huazhu:HZ101', providerId: 'huazhu', providerHotelId: 'HZ101', name: '全季·东站店', brand: '全季', distance: 350 },
  { idx: 2, hotelId: 'huazhu:HZ102', providerId: 'huazhu', providerHotelId: 'HZ102', name: '汉庭·二七店', brand: '汉庭', distance: 520 },
];

// getMonitorCompetitors 的成功桩(可调状态)
const mkCur = (over = {}) => ({
  ok: true,
  hotelName: BINDING.hotelName,
  rows: CIRCLE_ROWS.map((r) => ({ ...r })),
  competitorLimit: 3,
  cooldownDays: 7,
  canAdjustNow: true,
  nextAdjustAt: null,
  ...over,
});

// 搜索结果行(第 1 条与现圈重复,用于 dup 拦截;第 2 条全新)
const SEARCH_ROWS = [
  { providerId: 'huazhu', providerHotelId: 'HZ101', hotelId: 'huazhu:HZ101', name: '全季·东站店', brand: '全季', city: '郑州', price: 320 },
  { providerId: 'huazhu', providerHotelId: 'HZ200', hotelId: 'huazhu:HZ200', name: '全季·高铁站店', brand: '全季', city: '郑州', price: 280 },
];

// updateCompetitors 的成功桩(写后 N 家)
const mkUpdOk = (count) => ({
  ok: true,
  hotelName: BINDING.hotelName,
  rows: Array.from({ length: count }, (_, i) => ({ hotelId: `huazhu:HZ1${i + 1}x`, name: `竞对${i + 1}号店` })),
  competitorLimit: 3,
  cooldownDays: 7,
  nextAdjustAt: new Date('2026-10-16T12:00:00Z'),
});

// 多轮会话 Map 是模块级状态,跨用例会残留;每个用例前清零保证隔离
beforeEach(() => {
  __resetGroupSessionForTest();
  __resetSingleSessionForTest();
});

describe('competitorGuard 四道门(冷却→限额→跨品牌→归一)', () => {
  const ENT = { competitorLimit: 3, competitorChangeCooldownDays: 7, competitorCrossBrandEnabled: false };
  const NOW = 1700000000000;
  const item = { providerId: 'huazhu', competitorHotels: CIRCLE_ROWS.map(({ idx: _idx, ...r }) => r), competitorNextAdjustAt: null };

  it('门 1 冷却:存量标记在未来 → competitor_cooldown + remainDays', () => {
    const r = validateCompetitorChange({
      entitlements: ENT,
      item: { ...item, competitorNextAdjustAt: new Date(NOW + 3 * DAY_MS) },
      incomingRows: [...item.competitorHotels],
      now: NOW,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'competitor_cooldown');
    assert.equal(r.remainDays, 3);
    assert.match(r.error, /竞争圈酒店每店每 7 天仅可调整 1 次，3 天后可再修改/);
  });

  it('门 2 限额:提议 4 行 > 上限 3 → competitor_limit(先归一再判,不静默截断)', () => {
    const four = [...item.competitorHotels,
      { hotelId: 'huazhu:HZ300', providerId: 'huazhu', providerHotelId: 'HZ300', name: '桔子·会展店', distance: 800 },
      { hotelId: 'huazhu:HZ301', providerId: 'huazhu', providerHotelId: 'HZ301', name: '全季·高新区店', distance: 950 }];
    const r = validateCompetitorChange({ entitlements: ENT, item, incomingRows: four, now: NOW });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'competitor_limit');
    assert.equal(r.competitorLimit, 3);
    assert.match(r.error, /竞争圈酒店数量超出当前套餐上限（3）/);
  });

  it('门 3 跨品牌:免费档新增异集团行 → cross_brand_not_allowed', () => {
    const withJinjiang = [...item.competitorHotels, { hotelId: 'jinjiang:JJ001', providerId: 'jinjiang', providerHotelId: 'JJ001', name: '锦江都城·高铁店', distance: 900 }];
    const r = validateCompetitorChange({ entitlements: ENT, item, incomingRows: withJinjiang, now: NOW });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'cross_brand_not_allowed');
    assert.match(r.error, /当前套餐仅支持本集团竞争圈对比/);
  });

  it('门 3 ②-e:ctrip 本店豁免跨品牌门——免费档可选锦江/华住竞对（可选集本来就只能是跨品牌）', () => {
    const ctripItem = { providerId: 'ctrip', competitorHotels: [], competitorNextAdjustAt: null };
    const incoming = [
      { hotelId: 'jinjiang:JJ001', providerId: 'jinjiang', providerHotelId: 'JJ001', name: '锦江都城·高铁店', distance: 900 },
      { hotelId: 'huazhu:HZ001', providerId: 'huazhu', providerHotelId: 'HZ001', name: '全季·人民广场店', distance: 800 },
    ];
    const r = validateCompetitorChange({ entitlements: ENT, item: ctripItem, incomingRows: incoming, now: NOW });
    assert.equal(r.ok, true, 'ctrip 本店的跨品牌候选不属套餐升级拦截场景');
    assert.equal(r.rows.length, 2);
    assert.ok(r.rows.every((x) => x.providerId !== 'ctrip'), '竞争圈落库集不得含携程竞对');
  });

  it('门 3 grandfather:存量异集团行保留不拦(仅拦新增)', () => {
    const grandfathered = { providerId: 'huazhu', competitorHotels: [
      { hotelId: 'jinjiang:JJ001', providerId: 'jinjiang', name: '锦江都城·存量店', distance: 900 },
    ], competitorNextAdjustAt: null };
    const r = validateCompetitorChange({ entitlements: ENT, item: grandfathered, incomingRows: grandfathered.competitorHotels, now: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.rows.length, 1);
  });

  it('门 4 归一+冷却标记:成功写入集带 competitorNextAdjustAt = now + cooldownDays 天', () => {
    const r = validateCompetitorChange({ entitlements: ENT, item, incomingRows: item.competitorHotels, now: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.competitorLimit, 3);
    assert.equal(r.cooldownDays, 7);
    assert.equal(new Date(r.competitorNextAdjustAt).getTime(), NOW + 7 * DAY_MS);
    assert.ok(r.rows.every((x) => x.hotelId && x.name && x.providerId), '归一集必须保留 providerId/name/hotelId');
  });

  it('cooldownDays=0(专业版+):不校验存量标记、冷却标记写 null', () => {
    const r = validateCompetitorChange({
      entitlements: { ...ENT, competitorChangeCooldownDays: 0 },
      item: { ...item, competitorNextAdjustAt: new Date(NOW + 3 * DAY_MS) },
      incomingRows: item.competitorHotels,
      now: NOW,
    });
    assert.equal(r.ok, true, '0=不限冷却,存量标记不再拦截');
    assert.equal(r.competitorNextAdjustAt, null);
  });
});

describe('catalog 登记:competitor_add / competitor_remove', () => {
  it('competitor_add 已登记(implemented + setting 组 + 核心别名 + 无 primary)', () => {
    const it = getIntent('competitor_add');
    assert.ok(it, 'competitor_add 必须在 catalog.INTENTS 登记');
    assert.equal(it.implemented, true);
    assert.equal(it.group, 'setting');
    assert.ok(!it.primary, '新指令不设 primary,折叠进帮助页脚(与 P0-3 拍板一致)');
    assert.ok(it.aliases.includes('添加竞对'));
    assert.ok(it.aliases.includes('加竞对'));
  });

  it('competitor_remove 已登记(implemented + setting 组 + 核心别名)', () => {
    const it = getIntent('competitor_remove');
    assert.ok(it);
    assert.equal(it.implemented, true);
    assert.equal(it.group, 'setting');
    assert.ok(it.aliases.includes('移除竞对'));
    assert.ok(it.aliases.includes('删竞对'));
  });

  it('别名可解析:添加竞对/加竞对/移除竞对/删竞对 + buildAliasMap 收录', () => {
    assert.equal(parseIntent('添加竞对').intent, 'competitor_add');
    assert.equal(parseIntent('加竞对 全季').intent, 'competitor_add');
    assert.equal(parseIntent('移除竞对').intent, 'competitor_remove');
    assert.equal(parseIntent('删竞对').intent, 'competitor_remove');
    const map = buildAliasMap();
    assert.equal(map.get('添加竞对'), 'competitor_add');
    assert.equal(map.get('移除竞对'), 'competitor_remove');
  });
});

describe('群聊:competitor_add 多轮(owner 门 + 前置门 + 搜索→序号→写入)', () => {
  it('带词搜索:记 owner/绑定店,列表写明目标店与当前圈名额,搜索城市回落到绑定店', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async (userId, hotelId) => {
        assert.equal(userId, 'u1', '群内竞对操作对象=绑定店,读圈记绑定 owner');
        assert.equal(hotelId, 'WYN123');
        return mkCur();
      },
      searchHotelRows: async (userId, kw, cityHintHotelId) => {
        assert.equal(userId, 'u1', '发起人已过 owner 门,搜索记发起人');
        assert.equal(kw, '全季', '「添加竞对 全季」→ 关键词「全季」');
        assert.equal(cityHintHotelId, 'WYN123', '搜索城市回落到绑定店所在城市');
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /将加入「汉庭·郑州测试店」的竞争圈/);
    assert.match(out.content, /当前竞争圈：2\/3 家/);
    assert.match(out.content, /1\. 全季·东站店/);
    assert.match(out.content, /回复序号加入竞争圈/);
  });

  it('序号消费:第 2 条消息「2」→ updateCompetitors 收到「现有圈+选中行」完整集', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur(),
      searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
      updateCompetitors: async (userId, hotelId, incomingRows) => {
        assert.equal(userId, 'u1', '写入记 owner');
        assert.equal(hotelId, 'WYN123');
        assert.equal(incomingRows.length, 3, '现圈 2 家 + 新加 1 家');
        assert.equal(incomingRows[2].hotelId, 'huazhu:HZ200', '序号 2 = 搜索结果第 2 行');
        return mkUpdOk(3);
      },
    });
    const out1 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    assert.match(out1.content, /搜索“全季”结果/);
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 2'), deps);
    assert.match(out2.content, /已将「全季·高铁站店」加入「汉庭·郑州测试店」的竞争圈/);
    assert.match(out2.content, /当前竞争圈：3\/3 家/);
    assert.match(out2.content, /下次调整：7 天后/);
  });

  it('重复添加:选中行已在圈内 → 文案拦截且不调 updateCompetitors', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur(),
      searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
      updateCompetitors: async () => { throw new Error('重复添加不应触发写入'); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1'), deps);
    assert.match(out.content, /「全季·东站店」已在「汉庭·郑州测试店」的竞争圈中，无需重复添加/);
  });

  it('非 owner 发起 → 拒绝且不读圈不搜索', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u99' }),
      getMonitorCompetitors: async () => { throw new Error('非 owner 不应读圈'); },
      searchHotelRows: async () => { throw new Error('非 owner 不应搜索'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /仅店主人可调整本群绑定门店的竞争圈/);
  });

  it('冷却中:canAdjustNow=false → 直接回冷却文案,不搜索', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur({
        canAdjustNow: false,
        nextAdjustAt: new Date(Date.now() + 3 * DAY_MS),
      }),
      searchHotelRows: async () => { throw new Error('冷却中不应搜索'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    assert.match(out.content, /竞争圈每店每 7 天仅可调整 1 次，3 天后可再修改/);
  });

  it('已满:现圈 3/3 → 提示腾名额,不搜索', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur({ rows: [...CIRCLE_ROWS, { idx: 3, hotelId: 'huazhu:HZ103', providerId: 'huazhu', providerHotelId: 'HZ103', name: '汉庭·会展店', brand: '汉庭', distance: 800 }] }),
      searchHotelRows: async () => { throw new Error('已满不应搜索'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    assert.match(out.content, /竞争圈已满（3 家）/);
    assert.match(out.content, /先发「移除竞对」腾出名额/);
  });

  it('updateCompetitors 返回门控失败:透传 guard 文案(限额/跨品牌/冷却)', async () => {
    const cases = [
      { code: 'competitor_limit', error: '竞争圈酒店数量超出当前套餐上限（3）', expect: /竞争圈酒店数量超出当前套餐上限（3）/ },
      { code: 'cross_brand_not_allowed', error: '当前套餐仅支持本集团竞争圈对比，升级专业版可跨集团圈选', expect: /当前套餐仅支持本集团竞争圈对比/ },
      { code: 'competitor_cooldown', error: '竞争圈酒店每店每 7 天仅可调整 1 次，2 天后可再修改', expect: /2 天后可再修改/ },
    ];
    for (const c of cases) {
      __resetGroupSessionForTest();
      const deps = makeDeps({
        findActiveByChatid: async () => BINDING,
        findIdentity: async () => ({ status: 'active', userId: 'u1' }),
        getMonitorCompetitors: async () => mkCur(),
        searchHotelRows: async () => ({ ok: true, city: '郑州', rows: SEARCH_ROWS }),
        updateCompetitors: async () => ({ ok: false, code: c.code, error: c.error, remainDays: 2, competitorLimit: 3 }),
      });
      await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
      const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 2'), deps);
      assert.match(out.content, c.expect, `门控失败文案应透传:${c.code}`);
    }
  });

  it('未配对 → 引导配对且不读圈', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => null,
      getMonitorCompetitors: async () => { throw new Error('未配对不应读圈'); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对 全季'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
  });
});

describe('群聊:competitor_remove 多轮(列表→序号→二次确认→写剩余集)', () => {
  it('多家圈:列表渲染 → 序号 → 确认文案 → 「确认」写剩余集', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur({ rows: [...CIRCLE_ROWS, { idx: 3, hotelId: 'huazhu:HZ103', providerId: 'huazhu', providerHotelId: 'HZ103', name: '汉庭·会展店', brand: '汉庭', distance: 800 }] }),
      updateCompetitors: async (userId, hotelId, incomingRows) => {
        assert.equal(userId, 'u1');
        assert.equal(hotelId, 'WYN123');
        assert.equal(incomingRows.length, 2, '3 家去掉选中的第 2 家');
        assert.deepEqual(incomingRows.map((x) => x.hotelId), ['huazhu:HZ101', 'huazhu:HZ103'], '剩余集=原圈去掉选中行');
        return { ...mkUpdOk(2), rows: [{ hotelId: 'huazhu:HZ101', name: '全季·东站店' }, { hotelId: 'huazhu:HZ103', name: '汉庭·会展店' }] };
      },
    });
    const out1 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除竞对'), deps);
    assert.match(out1.content, /选择要移除的竞对/);
    assert.match(out1.content, /当前 3\/3 家/);
    assert.match(out1.content, /2\. 汉庭·二七店/);
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 2'), deps);
    assert.match(out2.content, /确认从「汉庭·郑州测试店」的竞争圈移除「汉庭·二七店」/);
    const out3 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认'), deps);
    assert.match(out3.content, /已从「汉庭·郑州测试店」的竞争圈移除「汉庭·二七店」/);
    assert.match(out3.content, /当前竞争圈：2\/3 家/);
  });

  it('单家圈:跳过列表直接进二次确认,确认后写空集', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur({ rows: [CIRCLE_ROWS[0]] }),
      updateCompetitors: async (_userId, _hotelId, incomingRows) => {
        assert.equal(incomingRows.length, 0, '单家移除 → 写空集');
        return { ...mkUpdOk(0), rows: [] };
      },
    });
    const out1 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除竞对'), deps);
    assert.match(out1.content, /确认从「汉庭·郑州测试店」的竞争圈移除「全季·东站店」/);
    const out2 = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认'), deps);
    assert.match(out2.content, /已从「汉庭·郑州测试店」的竞争圈移除「全季·东站店」/);
    assert.match(out2.content, /当前竞争圈：0\/3 家/);
  });

  it('空圈:提示先添加,不进多轮', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur({ rows: [] }),
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除竞对'), deps);
    assert.match(out.content, /竞争圈还没有对手/);
    assert.match(out.content, /「添加竞对」从周边候选圈选/, '2026-11-04 文案升级：主推周边候选圈选流');
  });

  it('确认时非发起人 → 拒绝执行', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async (_botId, fromUserid) =>
        (fromUserid === 'user-1' ? { status: 'active', userId: 'u1' } : { status: 'active', userId: 'u2' }),
      getMonitorCompetitors: async () => mkCur(),
      updateCompetitors: async () => { throw new Error('非发起人不应触发写入'); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除竞对'), deps);
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 1'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 确认', 'user-2'), deps);
    assert.match(out.content, /仅操作发起人可确认/);
  });

  it('取消:pendingAction 清空,不写入', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur(),
      updateCompetitors: async () => { throw new Error('取消不应触发写入'); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除竞对'), deps);
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 1'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 取消'), deps);
    assert.match(out.content, /已取消，未做任何改动/);
  });

  it('冷却中移除同样被拦(任一变更都算一次调整)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      getMonitorCompetitors: async () => mkCur({ canAdjustNow: false, nextAdjustAt: new Date(Date.now() + 5 * DAY_MS) }),
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 移除竞对'), deps);
    assert.match(out.content, /竞争圈每店每 7 天仅可调整 1 次，5 天后可再修改/);
  });
});

describe('单聊:competitor_add / competitor_remove 多轮', () => {
  it('competitor_add:目标=名下第一家,搜索城市回落到该店 → 序号 → 写入记本人', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async (userId, hotelId) => {
        assert.equal(userId, 'u1', '单聊读圈记本人');
        assert.equal(hotelId, 'WYN123', '无会话选中时目标=名下第一家');
        return mkCur();
      },
      searchHotelRows: async (_userId, kw, cityHintHotelId) => {
        assert.equal(kw, '全季');
        assert.equal(cityHintHotelId, 'WYN123', '搜索城市回落到目标店');
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
      updateCompetitors: async (userId, hotelId, incomingRows) => {
        assert.equal(userId, 'u1');
        assert.equal(hotelId, 'WYN123');
        assert.equal(incomingRows.length, 3);
        return mkUpdOk(3);
      },
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('添加竞对 全季'), deps);
    assert.match(out1.content, /将加入「汉庭·郑州测试店」的竞争圈/);
    const out2 = await handleSingleChat(FRAME_SINGLE('2'), deps);
    assert.match(out2.content, /已将「全季·高铁站店」加入「汉庭·郑州测试店」的竞争圈/);
  });

  it('competitor_remove:多家圈 → 列表 → 序号 → 确认 → 写剩余集(记本人)', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur(),
      updateCompetitors: async (userId, hotelId, incomingRows) => {
        assert.equal(userId, 'u1');
        assert.equal(hotelId, 'WYN123');
        assert.deepEqual(incomingRows.map((x) => x.hotelId), ['huazhu:HZ102'], '去掉选中的第 1 家');
        return { ...mkUpdOk(1), rows: [{ hotelId: 'huazhu:HZ102', name: '汉庭·二七店' }] };
      },
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('移除竞对'), deps);
    assert.match(out1.content, /选择要移除的竞对/);
    const out2 = await handleSingleChat(FRAME_SINGLE('1'), deps);
    assert.match(out2.content, /确认从「汉庭·郑州测试店」的竞争圈移除「全季·东站店」/);
    const out3 = await handleSingleChat(FRAME_SINGLE('确认'), deps);
    assert.match(out3.content, /已从「汉庭·郑州测试店」的竞争圈移除「全季·东站店」/);
    assert.match(out3.content, /当前竞争圈：1\/3 家/);
  });

  it('competitor_add 已满 → 提示腾名额', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur({ rows: [...CIRCLE_ROWS, { idx: 3, hotelId: 'huazhu:HZ103', providerId: 'huazhu', providerHotelId: 'HZ103', name: '汉庭·会展店', brand: '汉庭', distance: 800 }] }),
      searchHotelRows: async () => { throw new Error('已满不应搜索'); },
    });
    const out = await handleSingleChat(FRAME_SINGLE('添加竞对 全季'), deps);
    assert.match(out.content, /竞争圈已满（3 家）/);
  });

  it('competitor_remove 空圈 → 提示先添加', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur({ rows: [] }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('移除竞对'), deps);
    assert.match(out.content, /竞争圈还没有对手/);
  });

  it('competitor_remove 单家圈 → 跳列表直接确认 → 写空集', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur({ rows: [CIRCLE_ROWS[0]] }),
      updateCompetitors: async (_userId, _hotelId, incomingRows) => {
        assert.equal(incomingRows.length, 0);
        return { ...mkUpdOk(0), rows: [] };
      },
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('移除竞对'), deps);
    assert.match(out1.content, /确认从「汉庭·郑州测试店」的竞争圈移除「全季·东站店」/);
    const out2 = await handleSingleChat(FRAME_SINGLE('确认'), deps);
    assert.match(out2.content, /当前竞争圈：0\/3 家/);
  });

  it('单聊「帮助」回文字帮助,含两条新指令(方案 D 卡片交互已回退,纯关键词)', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('帮助'), deps);
    assert.equal(out.kind, 'reply', '卡片交互已回退,帮助回归文本回复');
    assert.match(out.content, /添加竞对/, '帮助含新增指令');
    assert.match(out.content, /移除竞对/, '帮助含移除指令');
  });
});

describe('deps 契约:daemon 须提供两个竞对操作依赖', () => {
  it('buildDbDepsFromModels(stub models) 下 getMonitorCompetitors/updateCompetitors 存在且为函数', async () => {
    const models = {
      User: { findById: () => ({ lean: async () => null }) },
      MonitorList: {
        findOne: () => ({ lean: async () => null }),
        findOneAndUpdate: async () => ({}),
        findOneAndDelete: async () => null,
        countDocuments: async () => 0,
        find: () => ({ sort: () => ({ lean: async () => [] }) }),
      },
      OperationLog: { create: async () => ({}) },
    };
    const deps = await buildDbDepsFromModels(models);
    assert.equal(typeof deps.getMonitorCompetitors, 'function', 'getMonitorCompetitors 必须在 daemon deps 中');
    assert.equal(typeof deps.updateCompetitors, 'function', 'updateCompetitors 必须在 daemon deps 中');
  });

  it('updateCompetitors 契约:查无监控记录返回 not_found', async () => {
    const models = {
      User: { findById: async (id) => ({ _id: id, plan: 'free', hotelLimit: 5 }) },
      MonitorList: { findOne: async () => null },
      OperationLog: { create: async () => ({}) },
    };
    const deps = await buildDbDepsFromModels(models);
    const r = await deps.updateCompetitors('u1', 'NOT-EXIST', []);
    assert.equal(r.ok, false);
    assert.equal(r.error, 'not_found');
  });

  it('getMonitorCompetitors 契约:查无监控记录返回 not_found', async () => {
    // 链式 stub 铁律:.findOne(...).lean() 是同步链,mongoose 真实 Query 同步可链;
    // async findOne 返回 Promise 上没有 .lean,必须同步返回带 lean 的对象。
    const models = {
      User: { findById: async (id) => ({ _id: id, plan: 'free', hotelLimit: 5 }) },
      MonitorList: { findOne: () => ({ lean: async () => null }) },
      OperationLog: { create: async () => ({}) },
    };
    const deps = await buildDbDepsFromModels(models);
    const r = await deps.getMonitorCompetitors('u1', 'NOT-EXIST');
    assert.equal(r.ok, false);
    assert.equal(r.error, 'not_found');
  });
});

// ---- 候选挑选流（2026-10-25 飞书单聊反馈）：裸发「添加竞对」列分集团候选 → 序号多选 → 写入 ----
// 单聊与群聊同步；带关键词的搜索模式保持兼容。
describe('添加竞对：分集团候选列表挑选（单聊/群聊同步）', () => {
  // 候选桩：华住 3 + 锦江 3，距离升序（normalizeNearbyCandidateRows 已分桶限 10/组）
  const CANDIDATE_ROWS = [
    { providerId: 'huazhu', providerHotelId: 'HZ201', hotelId: 'huazhu:HZ201', name: '全季·金水店', brand: '全季', city: '郑州', distance: 320 },
    { providerId: 'huazhu', providerHotelId: 'HZ202', hotelId: 'huazhu:HZ202', name: '汉庭·中原店', brand: '汉庭', city: '郑州', distance: 610 },
    { providerId: 'huazhu', providerHotelId: 'HZ203', hotelId: 'huazhu:HZ203', name: '桔子·东区店', brand: '桔子', city: '郑州', distance: 900 },
    { providerId: 'jinjiang', providerHotelId: 'JJ201', hotelId: 'jinjiang:JJ201', name: '维也纳·CBD店', brand: '维也纳', city: '郑州', distance: 450 },
    { providerId: 'jinjiang', providerHotelId: 'JJ202', hotelId: 'jinjiang:JJ202', name: '丽枫·高铁店', brand: '丽枫', city: '郑州', distance: 780 },
    { providerId: 'jinjiang', providerHotelId: 'JJ203', hotelId: 'jinjiang:JJ203', name: '喆啡·二七店', brand: '喆啡', city: '郑州', distance: 1200 },
  ];

  const mkDepsPick = (over = {}) => makeDeps({
    findActiveByChatid: async () => BINDING,
    findIdentity: async () => ({ status: 'active', userId: 'u1' }),
    getMonitorCompetitors: async () => mkCur(),
    getCompetitorCandidates: async () => ({ ok: true, rows: CANDIDATE_ROWS.map((r) => ({ ...r })), hasGeo: true }),
    updateCompetitors: async () => mkUpdOk(3),
    searchHotelRows: async () => ({ ok: false, error: 'no_result' }),
    ...over,
  });

  it('群聊裸发「添加竞对」→ 列分集团候选（华住/锦江分组 + 序号 + 距离 + 多选提示）', async () => {
    const deps = mkDepsPick();
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对'), deps);
    assert.match(out.content, /华住/);
    assert.match(out.content, /锦江/);
    assert.match(out.content, /1\. 全季·金水店/);
    assert.match(out.content, /维也纳·CBD店/);
    assert.match(out.content, /距离/);
    assert.match(out.content, /可多选/);
    assert.match(out.content, /汉庭·郑州测试店/); // 目标店标明
  });

  it('群聊多选「1 4」→ updateCompetitors 收到现圈+两家候选（现圈在前）', async () => {
    const updates = [];
    const deps = mkDepsPick({
      getMonitorCompetitors: async () => mkCur({ competitorLimit: 5 }),
      updateCompetitors: async (userId, hotelId, rows) => { updates.push({ userId, hotelId, rows }); return mkUpdOk(4); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1 4'), deps);
    assert.match(out.content, /全季·金水店/);
    assert.match(out.content, /维也纳·CBD店/);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].hotelId, BINDING.hotelId);
    const ids = updates[0].rows.map((r) => r.hotelId);
    assert.deepEqual(ids, ['huazhu:HZ101', 'huazhu:HZ102', 'huazhu:HZ201', 'jinjiang:JJ201']); // 现圈2 + 新增2
  });

  it('帮助菜单口径：添加竞对按候选挑选流描述（不再只写「搜索」）', () => {
    const it = getIntent('competitor_add');
    assert.ok(/分集团|候选/.test(it.desc), 'desc 须体现候选列表挑选，而非仅搜索');
  });

  it('多选中含已在圈内的序号 → 跳过该行并提示，其余照加', async () => {
    // 现圈含 HZ101（全季·东站店）；候选首行放同名同行模拟已在圈内
    const candidates = [
      { providerId: 'huazhu', providerHotelId: 'HZ101', hotelId: 'huazhu:HZ101', name: '全季·东站店', brand: '全季', distance: 300 },
      { providerId: 'huazhu', providerHotelId: 'HZ210', hotelId: 'huazhu:HZ210', name: '汉庭·新店', brand: '汉庭', distance: 800 },
    ];
    const updates = [];
    const deps = mkDepsPick({
      getCompetitorCandidates: async () => ({ ok: true, rows: candidates, hasGeo: true }),
      updateCompetitors: async (u, h, rows) => { updates.push(rows); return mkUpdOk(3); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1 2'), deps);
    assert.match(out.content, /已在竞争圈/);
    const ids = updates[0].map((r) => r.hotelId);
    assert.deepEqual(ids, ['huazhu:HZ101', 'huazhu:HZ102', 'huazhu:HZ210']); // 跳过重复，不重复写入
  });

  it('多选超出剩余名额 → 按选择顺序截断并提示（圈 2/3 选 2 新 → 只加 1）', async () => {
    const updates = [];
    const deps = mkDepsPick({
      updateCompetitors: async (u, h, rows) => { updates.push(rows); return mkUpdOk(3); },
    });
    await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对'), deps);
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 1 2'), deps);
    assert.match(out.content, /名额/);
    assert.equal(updates[0].length, 3);
    assert.deepEqual(updates[0].map((r) => r.hotelId), ['huazhu:HZ101', 'huazhu:HZ102', 'huazhu:HZ201']); // 只加了第 1 个新选
  });

  it('无坐标无快照 → 引导先采集，不调 updateCompetitors', async () => {
    const updates = [];
    const deps = mkDepsPick({
      getCompetitorCandidates: async () => ({ ok: true, rows: [], hasGeo: false }),
      updateCompetitors: async (u, h, rows) => { updates.push(rows); return mkUpdOk(1); },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对'), deps);
    assert.match(out.content, /首次采集/);
    assert.equal(updates.length, 0);
  });

  it('候选为空但有坐标（真无候选）→ 空态文案，不调 updateCompetitors', async () => {
    const deps = mkDepsPick({
      getCompetitorCandidates: async () => ({ ok: true, rows: [], hasGeo: true }),
    });
    const out = await handleAibotCommand(FRAME_GROUP('@HotelRadar 添加竞对'), deps);
    assert.match(out.content, /暂无候选/);
  });

  it('单聊裸发「添加竞对」→ 同流同文案（目标店=会话选中店）', async () => {
    const deps = mkDepsPick({
      getMonitorCompetitors: async () => mkCur({ competitorLimit: 5 }),
      listUserHotels: async () => [
        { hotelId: 'WYN123', hotelName: '汉庭·郑州测试店', providerId: 'huazhu' },
        { hotelId: 'OTHER', hotelName: '其他店', providerId: 'jinjiang' },
      ],
    });
    const out = await handleSingleChat(FRAME_SINGLE('添加竞对'), deps);
    assert.match(out.content, /华住/);
    assert.match(out.content, /汉庭·郑州测试店/);
    // 多选消费：单聊同一套序号语义
    const out2 = await handleSingleChat(FRAME_SINGLE('2 5'), deps);
    assert.match(out2.content, /汉庭·中原店/);
    assert.match(out2.content, /丽枫·高铁店/);
  });

  it('单聊多选写入目标店（会话选中店而非默认第一家）', async () => {
    const updates = [];
    const deps = mkDepsPick({
      getMonitorCompetitors: async () => mkCur({ competitorLimit: 5 }),
      listUserHotels: async () => [
        { hotelId: 'WYN123', hotelName: '汉庭·郑州测试店', providerId: 'huazhu' },
        { hotelId: 'OTHER', hotelName: '其他店', providerId: 'jinjiang' },
      ],
      updateCompetitors: async (u, h, rows) => { updates.push({ h, rows }); return mkUpdOk(4); },
    });
    await handleSingleChat(FRAME_SINGLE('添加竞对'), deps);
    await handleSingleChat(FRAME_SINGLE('1 4'), deps);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].h, 'WYN123');
    assert.equal(updates[0].rows.length, 4);
  });
});

describe('优化 1: 添加竞对 渠道前置引导与一句话品牌穿透', () => {
  it('一句话直达亚朵等携程系竞对 → 自动识别携程渠道并传递 explicitProviderId=ctrip', async () => {
    let capturedProvider = null;
    let capturedKw = null;
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur(),
      searchHotelRows: async (_userId, kw, cityHintHotelId, explicitProviderId) => {
        capturedKw = kw;
        capturedProvider = explicitProviderId;
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
    });
    const out = await handleSingleChat(FRAME_SINGLE('添加竞对 亚朵八大街店'), deps);
    assert.equal(capturedProvider, 'ctrip');
    assert.equal(capturedKw, '亚朵八大街店');
    assert.match(out.content, /【携程】搜索“亚朵八大街店”结果/);
  });

  it('显式指定集团序号或名称前缀（如「3 亚朵」或「携程 亚朵」）→ 剥离前缀并传递对应渠道', async () => {
    let capturedProvider = null;
    let capturedKw = null;
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur(),
      searchHotelRows: async (_userId, kw, cityHintHotelId, explicitProviderId) => {
        capturedKw = kw;
        capturedProvider = explicitProviderId;
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
    });
    const out = await handleSingleChat(FRAME_SINGLE('添加竞对 3 亚朵'), deps);
    assert.equal(capturedProvider, 'ctrip');
    assert.equal(capturedKw, '亚朵');
    assert.match(out.content, /【携程】搜索“亚朵”结果/);
  });

  it('仅输入集团前缀（如「添加竞对 3」或「添加竞对 携程」）→ 提示输入分店地标并进入多轮', async () => {
    let capturedProvider = null;
    let capturedKw = null;
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur(),
      searchHotelRows: async (_userId, kw, cityHintHotelId, explicitProviderId) => {
        capturedKw = kw;
        capturedProvider = explicitProviderId;
        return { ok: true, city: '郑州', rows: SEARCH_ROWS };
      },
    });
    const out1 = await handleSingleChat(FRAME_SINGLE('添加竞对 携程'), deps);
    assert.match(out1.content, /已锁定渠道：携程/);
    assert.match(out1.content, /请输入分店名称或地标关键词/);
    assert.equal(capturedProvider, null, '第 1 步不触发搜索');

    // 第 2 步输入分店名称
    const out2 = await handleSingleChat(FRAME_SINGLE('八大街'), deps);
    assert.equal(capturedProvider, 'ctrip');
    assert.equal(capturedKw, '八大街');
    assert.match(out2.content, /【携程】搜索“八大街”结果/);
  });

  it('未指定品牌且未命中时 → 提示未搜到并引导使用携程搜索', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN123', hotelName: '汉庭·郑州测试店' }],
      getMonitorCompetitors: async () => mkCur(),
      searchHotelRows: async () => ({ ok: false, error: 'no_result', city: '郑州', keyword: '未知名宿' }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('添加竞对 未知名宿'), deps);
    assert.match(out.content, /未搜到/);
    assert.match(out.content, /携程/);
  });
});

