// 方案 A（2026-10-25 用户拍板）：携程店查询死态引导。
// 背景：LP酒店(郑州东站店) 真实死态——用户从未绑定携程（CtripSession 无记录）、
// 无机器人身份（二维码推送不可达）、调度门静默跳过 → 查询永远「暂无数据」不提根因。
// 修复：单聊/群聊查询类意图命中携程店且会话非 active → 回执尾部追加绑定状态提示
// （未绑定 → 引导扫码；已绑定但过期 → 提示重新扫码自动恢复）。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { handleAibotCommand, handleSingleChat } from '../src/aibot/commandRouter.mjs';
import { __resetSingleSessionForTest } from '../src/aibot/commandRouter.mjs';

const CTRIP_BINDING = {
  hotelId: 'ctrip:132615689',
  hotelName: '喜鹊倾城酒店',
  chatid: 'C1',
  status: 'active',
  userId: 'u1',
};

const FRAME_GROUP = (content, fromUserid = 'user-1') => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: {
      msgid: 'm1',
      chatid: 'C1',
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

// 无数据的查询桩（触发「暂无数据」回执路径）
const mkDeps = (over = {}) => ({
  findActiveByChatid: async () => CTRIP_BINDING,
  findIdentity: async () => ({ status: 'active', userId: 'u1' }),
  getTodayPrice: async () => null,
  getOverview: async () => null,
  getCompetitorCompare: async () => null,
  getFuturePrices: async () => null,
  getAdvice: async () => null,
  getRecentAlerts: async () => [],
  now: () => new Date(),
  ...over,
});

beforeEach(() => __resetSingleSessionForTest());

describe('携程店查询死态引导（方案 A）', () => {
  it('群聊查携程店：未绑定（status null）→ 追加「扫码绑定」根因提示', async () => {
    const deps = mkDeps({ getCtripSessionStatus: async () => null });
    const out = await handleAibotCommand(FRAME_GROUP('@酒店助手 价格'), deps);
    assert.match(out.content, /携程渠道/);
    assert.match(out.content, /扫码绑定|账号绑定/);
    assert.match(out.content, /「采集」/);
  });

  it('群聊查携程店：已绑定但过期 → 追加「登录已过期，重新扫码自动恢复」提示', async () => {
    const deps = mkDeps({ getCtripSessionStatus: async () => ({ status: 'expired', lastLoginAt: new Date() }) });
    const out = await handleAibotCommand(FRAME_GROUP('@酒店助手 价格'), deps);
    assert.match(out.content, /登录已过期/);
    assert.match(out.content, /自动恢复/);
  });

  it('群聊查携程店：会话 active → 不追加提示（正常态零打扰）', async () => {
    const deps = mkDeps({ getCtripSessionStatus: async () => ({ status: 'active', lastLoginAt: new Date() }) });
    const out = await handleAibotCommand(FRAME_GROUP('@酒店助手 价格'), deps);
    assert.doesNotMatch(out.content, /携程渠道提示|登录已过期|扫码绑定/);
  });

  it('群聊查非携程店：不查会话不追加提示（零开销）', async () => {
    let sessionQueried = 0;
    const deps = mkDeps({
      findActiveByChatid: async () => ({ ...CTRIP_BINDING, hotelId: 'huazhu:HZ1', hotelName: '全季·测试店' }),
      getCtripSessionStatus: async () => { sessionQueried += 1; return { status: 'active' }; },
    });
    const out = await handleAibotCommand(FRAME_GROUP('@酒店助手 价格'), deps);
    assert.equal(sessionQueried, 0, '非携程店不得查询会话状态');
    assert.doesNotMatch(out.content, /携程/);
  });

  it('群聊概览/竞对/未来/库存/建议查询同样追加提示（六类查询全覆盖）', async () => {
    const deps = mkDeps({ getCtripSessionStatus: async () => null });
    for (const cmd of ['概览', '竞对', '未来', '库存', '建议']) {
      const out = await handleAibotCommand(FRAME_GROUP(`@酒店助手 ${cmd}`), deps);
      assert.match(out.content, /携程渠道/, `「${cmd}」查询须追根因提示`);
    }
  });

  it('群聊「采集」指令不加提示（scrape_now 自有 ctripHint 分支，不重复）', async () => {
    const deps = mkDeps({ getCtripSessionStatus: async () => null });
    const out = await handleAibotCommand(FRAME_GROUP('@酒店助手 采集'), deps);
    assert.doesNotMatch(out.content, /携程渠道，尚未完成扫码绑定/);
  });

  it('单聊查携程店：未绑定 → 同样追加根因提示（与群聊同口径）', async () => {
    const deps = mkDeps({
      listUserHotels: async () => [{ hotelId: 'ctrip:132615689', hotelName: '喜鹊倾城酒店', providerId: 'ctrip' }],
      getCtripSessionStatus: async () => null,
    });
    const out = await handleSingleChat(FRAME_SINGLE('价格'), deps);
    assert.match(out.content, /携程渠道/);
    assert.match(out.content, /「采集」/);
  });

  it('单聊查携程店：会话 active → 不追加提示', async () => {
    const deps = mkDeps({
      listUserHotels: async () => [{ hotelId: 'ctrip:132615689', hotelName: '喜鹊倾城酒店', providerId: 'ctrip' }],
      getCtripSessionStatus: async () => ({ status: 'active' }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('价格'), deps);
    assert.doesNotMatch(out.content, /携程渠道|登录已过期/);
  });
});
