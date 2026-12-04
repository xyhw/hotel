// 单聊路由:deps 契约 + handleSingleChat 行为。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDbDepsFromModels } from '../src/aibot/daemon.mjs';
import { handleSingleChat, handleAibotCommand, HANDLER_NO_REPLY } from '../src/aibot/commandRouter.mjs';

describe('单聊 deps 契约', () => {
  // 最小模型桩:本任务只验 deps 形状与降级,不连库
  const stubModels = {
    Alert: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) },
    ScrapeRecord: { findOne: () => ({ sort: () => ({ lean: async () => null }) }) },
    MonitorList: { find: () => ({ sort: () => ({ lean: async () => [] }) }) },
    AibotBot: { findById: () => ({ select: () => ({ lean: async () => null }) }), findOne: () => ({ select: () => ({ lean: async () => null }) }) },
    AibotBinding: {},
    AibotIdentity: {
      findOne: () => ({ lean: async () => null }),
      updateOne: async () => ({ modifiedCount: 1 }),
    },
  };

  it('deps 暴露单聊所需的 identity 方法', () => {
    const deps = buildDbDepsFromModels(stubModels);
    assert.equal(typeof deps.findIdentity, 'function');
    assert.equal(typeof deps.activateIdentity, 'function');
    assert.equal(typeof deps.listAllHotelsOverview, 'function');
    assert.equal(typeof deps.findPendingIdentityByCode, 'function');
  });

  it('findPendingIdentityByCode:botId 解析为 botRef 后按哈希查找 pending', async () => {
    const pendingDoc = { _id: 'id-pending', status: 'pending', identityCodeHash: 'hash123' };
    const models = {
      ...stubModels,
      AibotBot: {
        findOne: (q) => ({
          select: () => ({
            lean: async () => (q.botId === 'bot1' ? { _id: 'bot-ref' } : null),
          }),
        }),
      },
      AibotIdentity: {
        ...stubModels.AibotIdentity,
        findOne: (q) => ({
          select: () => ({
            lean: async () => (
              String(q.botRef) === 'bot-ref' && q.status === 'pending' && q.identityCodeHash === 'hash123'
                ? pendingDoc : null
            ),
          }),
        }),
      },
    };
    const deps = buildDbDepsFromModels(models);
    const r = await deps.findPendingIdentityByCode('bot1', 'hash123');
    assert.equal(r, pendingDoc);
  });

  it('findIdentity 无记录时返回 null', async () => {
    const deps = buildDbDepsFromModels(stubModels);
    const r = await deps.findIdentity('bot1', 'zhangsan');
    assert.equal(r, null);
  });

  it('findIdentity 命中路径:botId 解析为 botRef 后查身份', async () => {
    const identityDoc = { _id: 'id-1', userId: 'u1', status: 'active' };
    const models = {
      ...stubModels,
      AibotBot: { findOne: () => ({ select: () => ({ lean: async () => ({ _id: 'bot-ref' }) }) }) },
      AibotIdentity: {
        findOne: (q) => ({ lean: async () => (String(q.botRef) === 'bot-ref' ? identityDoc : null) }),
      },
    };
    const deps = buildDbDepsFromModels(models);
    const r = await deps.findIdentity('bot1', 'zhangsan');
    assert.equal(r, identityDoc);
  });

  it('activateIdentity 清空口令哈希与过期时间(防口令重放)', async () => {
    const updates = [];
    const models = {
      ...stubModels,
      AibotIdentity: {
        ...stubModels.AibotIdentity,
        updateOne: async (filter, op) => { updates.push({ filter, op }); return { modifiedCount: 1 }; },
      },
    };
    const deps = buildDbDepsFromModels(models);
    const ok = await deps.activateIdentity('id-1', 'zhangsan');
    assert.equal(ok, true);
    assert.equal(updates.length, 1);
    assert.equal(String(updates[0].filter._id), 'id-1');
    assert.equal(updates[0].op.$set.status, 'active');
    assert.equal(updates[0].op.$set.wecomUserid, 'zhangsan');
    assert.equal(updates[0].op.$set.identityCodeHash, '', '口令哈希必须被清空');
    assert.equal(updates[0].op.$set.identityCodeExpireAt, null);
    assert.ok(updates[0].op.$set.boundAt instanceof Date);
  });

  it('listAllHotelsOverview:告警数降序,同值按 addedAt 升序,映射价格/售罄率', async () => {
    const hotels = [
      { hotelId: 'h1', name: '甲店', addedAt: new Date('2026-10-01') },
      { hotelId: 'h2', name: '乙店', addedAt: new Date('2026-10-02') },
      { hotelId: 'h3', name: '丙店', addedAt: new Date('2026-10-03') },
    ];
    const alertCounts = { h1: 0, h2: 2, h3: 2 };
    const models = {
      ...stubModels,
      MonitorList: { find: () => ({ sort: () => ({ lean: async () => hotels }) }) },
      ScrapeRecord: {
        findOne: () => ({ sort: () => ({ lean: async () => ({ minPrice: 328, soldOutRate: 12 }) }) }),
      },
      Alert: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }), countDocuments: async (q) => alertCounts[q.hotelId] },
    };
    const deps = buildDbDepsFromModels(models);
    const rows = await deps.listAllHotelsOverview('u1');
    assert.equal(rows.length, 3);
    // 告警降序:h2/h3(2 条)在前,h1(0 条)在后;同值 2 条按 addedAt 升序(h2 早于 h3)
    assert.equal(rows[0].hotelId, 'h2');
    assert.equal(rows[1].hotelId, 'h3');
    assert.equal(rows[2].hotelId, 'h1');
    assert.equal(rows[0].minPrice, 328);
    assert.equal(rows[0].soldOutRate, 12);
    assert.equal(rows[0].alertCount, 2);
  });

  it('listAllHotelsOverview:今日告警按北京时间日界统计', async () => {
    let seenGte = null;
    const models = {
      ...stubModels,
      MonitorList: { find: () => ({ sort: () => ({ lean: async () => [{ hotelId: 'h1', name: '甲店', addedAt: new Date() }] }) }) },
      Alert: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }), countDocuments: async (q) => { seenGte = q.sentAt?.$gte; return 0; } },
    };
    const deps = buildDbDepsFromModels(models);
    await deps.listAllHotelsOverview('u1');
    // shanghaiDayStart 的特征:UTC 小时为 16(北京 0 点 = UTC 前日 16 点)
    assert.equal(seenGte.getUTCHours(), 16);
    assert.equal(seenGte.getUTCMinutes(), 0);
  });
});

// 构造单聊帧(SDK 契约:单聊无 chatid,身份由 from.userid 决定)
function singleFrame(text, userid = 'zhangsan', botId = 'bot-1') {
  return {
    botId,
    frame: { body: { chattype: 'single', from: { userid }, text: { content: text }, msgtype: 'text' } },
  };
}

describe('单聊冷启动（未配对）', () => {
  it('未配对时任何内容都给引导文案', async () => {
    const deps = { findIdentity: async () => null };
    const out = await handleSingleChat(singleFrame('你好'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
  });

  it('单聊不受群守卫拦截(不再返回 NO_REPLY)', async () => {
    const out = await handleAibotCommand(singleFrame('你好'), { findIdentity: async () => null });
    assert.notEqual(out, HANDLER_NO_REPLY);
  });
});

const activeIdentity = { _id: 'id1', status: 'active', userId: 'u1', botRef: 'b1', wecomUserid: 'zhangsan' };
function depsWithActive(extra = {}) {
  return {
    findIdentity: async () => activeIdentity,
    touchIdentity: async () => {},
    ...extra,
  };
}

describe('单聊指令集（已配对）', () => {
  it('群语义指令被屏蔽并给出提示', async () => {
    // 2026-11-04：「切换 1」移出屏蔽列表——单聊多店账号支持切换门店（优化 2）
    for (const t of ['绑定 HR-ABC123', '解绑', '本群酒店']) {
      const out = await handleSingleChat(singleFrame(t), depsWithActive());
      assert.match(out.content, /门店群里使用/, `「${t}」应被屏蔽`);
    }
  });

  it('告警设置查询与双通/仅私聊切换持久化', async () => {
    let mode = 'private';
    const deps = depsWithActive({
      getAlertPushMode: async () => mode,
      setAlertPushMode: async (_userId, next) => { mode = next; },
    });
    const shown = await handleSingleChat(singleFrame('告警设置'), deps);
    assert.match(shown.content, /仅私聊/);
    const both = await handleSingleChat(singleFrame('群+私聊'), deps);
    assert.match(both.content, /群 \+ 私聊/);
    assert.equal(mode, 'both');
    const direct = await handleSingleChat(singleFrame('仅私聊'), deps);
    assert.match(direct.content, /仅私聊/);
    assert.equal(mode, 'private');
  });

  it('群聊发送告警设置提示在私聊处理', async () => {
    const out = await handleAibotCommand({
      botId: 'bot-1', frame: { body: { chattype: 'group', chatid: 'g1', text: { content: '@HotelRadar 告警设置' } } },
    }, { findActiveByChatid: async () => null });
    assert.match(out.content, /私聊机器人/);
  });

  it('全部门店概览:走 listAllHotelsOverview 并逐店一行', async () => {
    const deps = depsWithActive({
      listAllHotelsOverview: async () => ([
        { hotelId: 'h1', hotelName: '甲店', minPrice: 328, soldOutRate: 12, alertCount: 1 },
        { hotelId: 'h2', hotelName: '乙店', minPrice: 456, soldOutRate: 0, alertCount: 0 },
      ]),
    });
    const out = await handleSingleChat(singleFrame('全部门店'), deps);
    assert.match(out.content, /甲店/);
    assert.match(out.content, /乙店/);
    assert.match(out.content, /¥328/);
  });

  it('概览/价格等按 identity.userId 查询', async () => {
    let seen = null;
    const deps = depsWithActive({
      listUserHotels: async (userId) => { seen = userId; return [{ hotelId: 'h1', hotelName: '甲店', minPrice: 300 }]; },
    });
    await handleSingleChat(singleFrame('我的酒店'), deps);
    assert.equal(seen, 'u1');
  });

  it('单聊「库存」与「价格」分流:库存看房态散布,不输出价格块', async () => {
    const rooms = [
      { name: '大床房', minPrice: 300, stock: 0, status: '售罄' },
      { name: '标间', minPrice: 320, stock: 12, status: '充足' },
    ];
    const deps = depsWithActive({
      listUserHotels: async () => [{ hotelId: 'h1', hotelName: '甲店' }],
      getTodayPrice: async () => ({ hotelName: '甲店', minPrice: 300, avgPrice: 310, soldOutRate: 8, rooms }),
    });
    const price = await handleSingleChat(singleFrame('价格'), deps);
    const stock = await handleSingleChat(singleFrame('库存'), deps);
    assert.match(price.content, /今日房价/, '「价格」仍是价格块');
    assert.match(stock.content, /库存房态/, '「库存」应走房态块,不能与价格同文');
    assert.doesNotMatch(stock.content, /今日房价/);
  });

  it('竞对解读统计全部对手(不因 slice(1) 漏掉首个)', async () => {
    // mine 是逐行重复的我方价字段;rows 全是对手。首个对手 ¥96 是最低价:
    // 若误用 slice(1) 会算出最低 ¥249,解读口径就错了。
    const deps = depsWithActive({
      listUserHotels: async () => [{ hotelId: 'h1', hotelName: '甲店' }],
      getCompetitorCompare: async () => ({
        rows: [
          { name: '对手A', minPrice: 96, mine: 185 },
          { name: '对手B', minPrice: 250, mine: 185 },
        ],
      }),
    });
    const out = await handleSingleChat(singleFrame('竞对'), deps);
    assert.match(out.content, /¥96/, '解读应看到首个对手的价格 96');
    assert.match(out.content, /¥96 到 ¥250/, '区间下限应是 96 而非 249');
  });

  it('长店名列表行截断,不把整行撑过手机屏', async () => {
    const deps = depsWithActive({
      listAllHotelsOverview: async () => ([
        { hotelId: 'h1', hotelName: '维也纳酒店（5.0深化版平顶山卫东区万达广场店）', minPrice: 250, soldOutRate: 11, alertCount: 1 },
      ]),
    });
    const out = await handleSingleChat(singleFrame('全部门店'), deps);
    const listLine = out.content.split('\n').find((l) => l.startsWith('1.'));
    assert.ok(listLine.length < 60, `列表行不应过长,实为 ${listLine.length} 字符`);
    assert.match(listLine, /…/, '长店名应被截断');
  });
});

describe('单聊内配对', () => {
  it('发送合法口令且校验通过 → 配对成功', async () => {
    let activated = null;
    const deps = {
      findIdentity: async () => null,
      findPendingIdentityByCode: async (_botId, hash) => ({
        _id: 'id1',
        identityCodeHash: hash,
        identityCodeExpireAt: new Date(Date.now() + 60000),
      }),
      activateIdentity: async (id, userid) => { activated = { id, userid }; return true; },
    };
    const out = await handleSingleChat(singleFrame('HR-ABC123'), deps);
    assert.match(out.content, /配对成功/);
    assert.equal(activated.userid, 'zhangsan');
  });

  it('口令无效 → 提示重新生成', async () => {
    const deps = {
      findIdentity: async () => null,
      findPendingIdentityByCode: async () => null,
    };
    const out = await handleSingleChat(singleFrame('HR-ZZZZZZ'), deps);
    assert.match(out.content, /口令无效|重新生成/);
  });
});

describe('identity API 契约', () => {
  it('identity 路由模块导出的处理器存在', async () => {
    const mod = await import('../src/routes/aibot.mjs');
    assert.ok(mod.default, 'router 默认导出存在');
    // 通过 router.stack 检查三个路径已注册
    const paths = mod.default.stack
      .filter((l) => l.route)
      .map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
    assert.ok(paths.some((p) => p === 'POST /identity/code'), `缺少 POST /identity/code，实际: ${paths.join(', ')}`);
    assert.ok(paths.some((p) => p === 'GET /identities'));
    assert.ok(paths.some((p) => p === 'DELETE /identities/:id'));
  });
});

describe('单聊序号下钻（简版）', () => {
  it('「全部门店」后回「1」→ 返回第 1 家店详情', async () => {
    const deps = depsWithActive({
      listAllHotelsOverview: async () => ([
        { hotelId: 'h1', hotelName: '店A', minPrice: 300, soldOutRate: 10, alertCount: 0 },
        { hotelId: 'h2', hotelName: '店B', minPrice: 400, soldOutRate: 0, alertCount: 0 },
      ]),
      getOverview: async (_uid, hotelId) => ({ hotelId, hotelName: '店A', minPrice: 300, roomCount: 5, alertCount: 0 }),
    });
    const menu = await handleSingleChat(singleFrame('全部门店', 'wecom-u1'), deps);
    assert.match(menu.content, /回复序号/, '列表应提示可回序号下钻');
    const detail = await handleSingleChat(singleFrame('1', 'wecom-u1'), deps);
    assert.match(detail.content, /店A/, '应返回第 1 家店详情');
    assert.match(detail.content, /概览|最低/);
  });

  it('无上下文时回「1」→ 不报错（走正常解析）', async () => {
    const out = await handleSingleChat(singleFrame('1', 'wecom-u9'), depsWithActive());
    assert.ok(out && typeof out.content === 'string');
  });

  it('越界「99」→ 不报错，走正常解析', async () => {
    const deps = depsWithActive({
      listAllHotelsOverview: async () => ([{ hotelId: 'h1', hotelName: '店A', minPrice: 300 }]),
      getOverview: async () => ({}),
    });
    await handleSingleChat(singleFrame('全部门店', 'wecom-u2'), deps);
    const out = await handleSingleChat(singleFrame('99', 'wecom-u2'), deps);
    assert.ok(out && typeof out.content === 'string');
  });

  it('TTL 过期后回序号 → 走正常解析', async () => {
    const deps = depsWithActive({
      listAllHotelsOverview: async () => ([{ hotelId: 'h1', hotelName: '店A', minPrice: 300 }]),
      getOverview: async () => ({}),
    });
    await handleSingleChat(singleFrame('全部门店', 'wecom-u3'), deps);
    const clock = new Date(Date.now() + 31 * 60 * 1000);
    const realNow = Date.now;
    Date.now = () => clock.getTime();
    try {
      const out = await handleSingleChat(singleFrame('1', 'wecom-u3'), deps);
      assert.ok(out && typeof out.content === 'string');
    } finally {
      Date.now = realNow;
    }
  });
});

describe('单聊序号下钻 v2（列表编号 + 序号+功能）', () => {
  const twoHotels = [
    { hotelId: 'h1', hotelName: '店A', minPrice: 300, soldOutRate: 10, alertCount: 0 },
    { hotelId: 'h2', hotelName: '店B', minPrice: 400, soldOutRate: 0, alertCount: 2 },
  ];
  // 与菜单一致的 listUserHotels 顺序(addedAt 升序:店A在前)
  function drillDeps(over = {}) {
    return depsWithActive({
      listAllHotelsOverview: async () => twoHotels,
      listUserHotels: async () => [{ hotelId: 'h1', hotelName: '店A' }, { hotelId: 'h2', hotelName: '店B' }],
      getOverview: async (_u, hid) => ({ hotelId: hid, minPrice: hid === 'h2' ? 400 : 300, roomCount: 5, alertCount: hid === 'h2' ? 2 : 0 }),
      getTodayPrice: async (_u, hid) => ({ hotelId: hid, minPrice: hid === 'h2' ? 420 : 320, rooms: [{ name: '大床房', price: hid === 'h2' ? 420 : 320, status: '正常' }] }),
      getAdvice: async (_u, hid) => ({ hotelId: hid, summary: hid === 'h2' ? '店B-跟随竞对小幅提价' : '店A-保持现价' }),
      ...over,
    });
  }

  it('「全部门店」列表行带 1./2. 序号', async () => {
    const menu = await handleSingleChat(singleFrame('全部门店', 'wecom-d1'), drillDeps());
    assert.match(menu.content, /1\.\s*店A/);
    assert.match(menu.content, /2\.\s*店B/);
  });

  it('「2 价格」→ 查第 2 家店(店B),而非第一家', async () => {
    const deps = drillDeps();
    await handleSingleChat(singleFrame('全部门店', 'wecom-d2'), deps);
    const out = await handleSingleChat(singleFrame('2 价格', 'wecom-d2'), deps);
    assert.match(out.content, /店B/);
    assert.match(out.content, /420/);
  });

  it('「建议 2」(功能+序号) → 第 2 家店的建议', async () => {
    const deps = drillDeps();
    await handleSingleChat(singleFrame('全部门店', 'wecom-d3'), deps);
    const out = await handleSingleChat(singleFrame('建议 2', 'wecom-d3'), deps);
    assert.match(out.content, /店B-跟随竞对小幅提价/);
  });

  it('回「2」选中后,裸「价格」也查店B(当前门店上下文)', async () => {
    const deps = drillDeps();
    await handleSingleChat(singleFrame('全部门店', 'wecom-d4'), deps);
    await handleSingleChat(singleFrame('2', 'wecom-d4'), deps);
    const out = await handleSingleChat(singleFrame('价格', 'wecom-d4'), deps);
    assert.match(out.content, /店B/);
  });

  it('「9 价格」越界 → 明确提示且不设置当前门店', async () => {
    const deps = drillDeps();
    await handleSingleChat(singleFrame('全部门店', 'wecom-d5'), deps);
    const out = await handleSingleChat(singleFrame('9 价格', 'wecom-d5'), deps);
    assert.match(out.content, /超出范围/);
    const after = await handleSingleChat(singleFrame('价格', 'wecom-d5'), deps);
    assert.match(after.content, /店A/, '越界不应设置当前门店');
  });

  it('「2 zzqq」不可识别功能词 → 落回正常解析且不设置当前门店', async () => {
    const deps = drillDeps();
    await handleSingleChat(singleFrame('全部门店', 'wecom-d6'), deps);
    const out = await handleSingleChat(singleFrame('2 zzqq', 'wecom-d6'), deps);
    assert.ok(out && typeof out.content === 'string');
    const after = await handleSingleChat(singleFrame('价格', 'wecom-d6'), deps);
    assert.match(after.content, /店A/);
  });
});