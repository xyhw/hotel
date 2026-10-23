// test/botOnboardingFlow.test.mjs
// 测试：飞书/企微单聊 零门槛静默建号（用户名绑定平台身份 ID）+ 三阶添加酒店全流程 + 改名指令。
// 2026-10-22 改版：冷启动不再问「怎么称呼」——任意首条消息直接自动建号，
// 首条消息智能分流：集团选择 → 漏斗第 2 阶；「添加酒店…」→ 一句话智能穿透；寒暄 → 第一步引导。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  handleSingleChat,
  __resetSingleSessionForTest,
} from '../src/aibot/commandRouter.mjs';

function makeFrame(text, fromId = 'ou_feishu_test_user_01') {
  return {
    botId: 'cli_feishu_app_test',
    platform: 'feishu',
    feishuTenantKey: 'tenant_test',
    feishuUnionId: 'on_union_test_01',
    feishuMessageId: `om_msg_test_${Math.random().toString(36).slice(2, 8)}`,
    frame: {
      body: {
        chattype: 'single',
        from: { userid: fromId },
        text: { content: text },
      },
    },
  };
}

function makeRegisterMock(state) {
  // state: { activatedIdentity } —— 建号后 findIdentity 立即可查到（模拟真实 daemon 行为）
  return async (args) => {
    state.activatedIdentity = {
      _id: 'ident_123',
      userId: 'u_new_123',
      platform: args.platform,
      feishuOpenId: args.openId,
      status: 'active',
    };
    state.registerArgs = { ...args };
    return {
      ok: true,
      user: { _id: 'u_new_123', username: 'fs_feishu_test_user_01', nickname: '飞书用户' },
      identity: state.activatedIdentity,
    };
  };
}

describe('机器人单聊冷启动静默建号与添加酒店全流程', () => {
  beforeEach(() => {
    if (typeof __resetSingleSessionForTest === 'function') {
      __resetSingleSessionForTest();
    }
  });

  it('未建档用户发送「你好」→ 静默自动建号 + 直接给第一步选集团引导（不再问称呼）', async () => {
    const state = {};
    const deps = {
      findIdentity: async () => state.activatedIdentity || null,
      findPendingIdentityByCode: async () => null,
      registerUserByBot: makeRegisterMock(state),
    };

    const out = await handleSingleChat(makeFrame('你好'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /专属账号已创建/);
    assert.match(out.content, /第 1 步 · 选择您的酒店集团/);
    assert.match(out.content, /1\.\s*华住/);
    assert.match(out.content, /2\.\s*锦江/);
    assert.match(out.content, /3\.\s*携程/);
    // 不再问称呼（旧流程问「请问怎么称呼您」）
    assert.doesNotMatch(out.content, /怎么称呼/);
    assert.doesNotMatch(out.content, /用户名/);
    // 自动模式契约：username 传空串（由 daemon 从平台 ID 派生 fs_<openId>），openId 透传
    assert.equal(state.registerArgs.username, '');
    assert.equal(state.registerArgs.openId, 'ou_feishu_test_user_01');
    assert.equal(state.registerArgs.platform, 'feishu');
  });

  it('全流程端到端：首条「1」建号+选华住 → 郑州 → 绿博大道 → 序号 1 → 成功添加 → 状态机复位', async () => {
    const state = {};
    let monitoredHotel = null;
    let searchArgs = null;

    const deps = {
      findIdentity: async () => state.activatedIdentity || null,
      findPendingIdentityByCode: async () => null,
      registerUserByBot: makeRegisterMock(state),
      searchHotelRows: async (userId, kw, city, providerId) => {
        searchArgs = { userId, kw, city, providerId };
        return {
          ok: true,
          city,
          providerId,
          rows: [
            {
              hotelId: 'huazhu:9026115',
              providerHotelId: '9026115',
              providerId: 'huazhu',
              name: '全季酒店(郑州绿博大道方特店)',
              brand: '全季',
              city,
            },
            {
              hotelId: 'huazhu:9026116',
              providerHotelId: '9026116',
              providerId: 'huazhu',
              name: '全季酒店(郑州东站绿博大道店)',
              brand: '全季',
              city,
            },
          ],
        };
      },
      addMonitorHotel: async (userId, row) => {
        monitoredHotel = { userId, ...row };
        return { ok: true, hotelName: row.name, competitorCount: 3 };
      },
      getTodayPrice: async () => ({ minPrice: 254, rooms: [{ name: '高级大床房', minPrice: 254 }] }),
    };

    // 1. 首条消息「1」→ 建号 + 已选华住 + 直接问城市（一步完成建号与集团选择）
    const r1 = await handleSingleChat(makeFrame('1'), deps);
    assert.match(r1.content, /专属账号已创建/);
    assert.match(r1.content, /已选平台：华住/);
    assert.match(r1.content, /请问分店位于哪个城市/);

    // 2. 用户回复城市「郑州」→ 引导输入分店名称关键词
    const r2 = await handleSingleChat(makeFrame('郑州'), deps);
    assert.match(r2.content, /已选城市：郑州/);
    assert.match(r2.content, /请输入分店名称或地标关键词/);

    // 3. 用户回复分店名「绿博大道」→ 调用搜索并输出带序号的候选列表
    const r3 = await handleSingleChat(makeFrame('绿博大道'), deps);
    assert.match(r3.content, /找到以下 \*\*华住\*\* 旗下酒店/);
    assert.match(r3.content, /1\.\s*全季酒店\(郑州绿博大道方特店\)/);
    assert.equal(searchArgs.city, '郑州');
    assert.equal(searchArgs.providerId, 'huazhu');
    assert.equal(searchArgs.kw, '绿博大道');

    // 4. 用户回复「1」→ 添加该酒店并给出首采盘口速报
    const r4 = await handleSingleChat(makeFrame('1'), deps);
    assert.match(r4.content, /成功添加监控酒店/);
    assert.match(r4.content, /全季酒店\(郑州绿博大道方特店\)/);
    assert.match(r4.content, /今日盘口速报|最低/);
    assert.match(r4.content, /改名 xx/);
    assert.equal(monitoredHotel.hotelId, 'huazhu:9026115');

    // 5. 完成后状态机复位，恢复正常指令响应
    const r5 = await handleSingleChat(makeFrame('帮助'), deps);
    assert.match(r5.content, /酒店助手 · 个人版/);
  });

  it('新用户首条消息即「添加酒店 全季 郑州绿博大道店」→ 建号后一句话智能穿透直接出候选', async () => {
    const state = {};
    let searchArgs = null;
    const deps = {
      findIdentity: async () => state.activatedIdentity || null,
      findPendingIdentityByCode: async () => null,
      registerUserByBot: makeRegisterMock(state),
      searchHotelRows: async (userId, kw, city, providerId) => {
        searchArgs = { userId, kw, city, providerId };
        return {
          ok: true,
          city,
          providerId,
          rows: [
            {
              hotelId: 'huazhu:9026115',
              providerHotelId: '9026115',
              providerId: 'huazhu',
              name: '全季酒店(郑州绿博大道方特店)',
              brand: '全季',
              city,
            },
          ],
        };
      },
      addMonitorHotel: async (userId, row) => ({ ok: true, hotelName: row.name, competitorCount: 0 }),
    };

    const r = await handleSingleChat(makeFrame('添加酒店 全季 郑州绿博大道店'), deps);
    // 智能穿透：不落回漏斗问集团/城市，直接检索出候选列表
    assert.match(r.content, /找到以下 \*\*华住\*\* 旗下酒店/);
    assert.equal(searchArgs.providerId, 'huazhu');
    assert.equal(searchArgs.city, '郑州');
    assert.match(r.content, /全季酒店\(郑州绿博大道方特店\)/);
  });

  it('中途回复「取消」→ 友好清空状态机', async () => {
    const state = {};
    const deps = {
      findIdentity: async () => state.activatedIdentity || null,
      findPendingIdentityByCode: async () => null,
      registerUserByBot: makeRegisterMock(state),
    };
    await handleSingleChat(makeFrame('你好'), deps);
    const rCancel = await handleSingleChat(makeFrame('取消'), deps);
    assert.match(rCancel.content, /已取消操作/);
  });

  it('添加携程酒店时登录态不可用 → 成功回执附扫码绑定提示；登录态有效 → 无提示', async () => {
    const state = {};
    function makeCtripDeps(sessionStatus) {
      return {
        findIdentity: async () => state.activatedIdentity || null,
        findPendingIdentityByCode: async () => null,
        registerUserByBot: makeRegisterMock(state),
        searchHotelRows: async (userId, kw, city, providerId) => ({
          ok: true,
          city,
          providerId,
          rows: [
            {
              hotelId: 'ctrip:ctrip_871234',
              providerHotelId: 'ctrip_871234',
              providerId: 'ctrip',
              name: '亚朵酒店(郑州八大街店)',
              brand: '亚朵',
              city,
            },
          ],
        }),
        addMonitorHotel: async (userId, row) => ({ ok: true, hotelName: row.name, competitorCount: 0 }),
        getCtripSessionStatus: async () => sessionStatus,
      };
    }

    // 场景 A：登录态 rebinding（daemon 已触发二维码推送）→ 选序号后的成功回执告知「二维码已推送」
    const depsA = makeCtripDeps({ status: 'rebinding' });
    const listA = await handleSingleChat(makeFrame('添加酒店 亚朵 郑州八大街店'), depsA);
    assert.match(listA.content, /找到以下 \*\*携程\*\* 旗下酒店/);
    const rA = await handleSingleChat(makeFrame('1'), depsA);
    assert.match(rA.content, /成功添加监控酒店：亚朵酒店\(郑州八大街店\)/);
    assert.match(rA.content, /绑定二维码已推送到本会话/);
    assert.match(rA.content, /7 分钟内/);

    // 场景 B：登录态 active → 正常回执，无绑定提示
    __resetSingleSessionForTest();
    state.activatedIdentity = null;
    const depsB = makeCtripDeps({ status: 'active' });
    await handleSingleChat(makeFrame('添加酒店 亚朵 郑州八大街店'), depsB);
    const rB = await handleSingleChat(makeFrame('1'), depsB);
    assert.match(rB.content, /成功添加监控酒店：亚朵酒店\(郑州八大街店\)/);
    assert.doesNotMatch(rB.content, /扫码登录/);

    // 场景 C：从未绑定（null）→ 成功回执预告二维码稍后到达
    __resetSingleSessionForTest();
    state.activatedIdentity = null;
    const depsC = makeCtripDeps(null);
    await handleSingleChat(makeFrame('添加酒店 亚朵 郑州八大街店'), depsC);
    const rC = await handleSingleChat(makeFrame('1'), depsC);
    assert.match(rC.content, /成功添加监控酒店：亚朵酒店\(郑州八大街店\)/);
    assert.match(rC.content, /绑定二维码稍后会推送到本会话/);
  });

  it('已建号用户改名：「改名」缺参给格式提示；「改名 张店长」更新称呼', async () => {
    let savedNickname = null;
    const deps = {
      findIdentity: async () => ({ _id: 'ident_789', userId: 'u_789', platform: 'feishu', status: 'active' }),
      findPendingIdentityByCode: async () => null,
      updateUserNickname: async (userId, nickname) => {
        savedNickname = { userId, nickname };
        return { ok: true, nickname, username: 'fs_xxx' };
      },
    };

    const r1 = await handleSingleChat(makeFrame('改名'), deps);
    assert.match(r1.content, /格式：\*\*改名 xx\*\*/);
    assert.equal(savedNickname, null);

    const r2 = await handleSingleChat(makeFrame('改名 张店长'), deps);
    assert.match(r2.content, /以后就叫您「张店长」/);
    assert.equal(savedNickname.nickname, '张店长');
    assert.equal(savedNickname.userId, 'u_789');
  });
});
