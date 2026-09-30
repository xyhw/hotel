import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import { pushAlertNotification } from '../src/services/alertService.mjs';
import { setWecomBotFetchForTest, resetWecomBotRateStateForTest } from '../src/services/wecomBotService.mjs';
import * as wecomBot from '../src/services/wecomBotService.mjs';

// ---- 桩:webhook 腿 fetch + aibot 腿 ----
let wecomCalls = [];
function stubWecomFetch() {
  setWecomBotFetchForTest(async (url, init) => {
    wecomCalls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) };
  });
}

let aibotPushes = [];
async function stubAibotPush(payload) {
  aibotPushes.push(payload);
  return { ok: true };
}

const PRICE_RULE = { metric: 'price_change_pct', operator: 'gte', threshold: 5, severity: 'high', name: '价格波动提醒' };
const LATEST = {
  hotelId: 'WYN123',
  hotelName: '汉庭·郑州测试店',
  minPrice: 434,
  rooms: [{ name: '大床房', minPrice: 434 }],
};
const USER_ID = 'u-1';

// 绑定视图:机器人凭证在 bot 上,绑定只带 botRef
function makeBinding(over = {}) {
  return {
    userId: USER_ID,
    hotelId: 'WYN123',
    chatid: 'CHAT-1',
    status: 'active',
    webhookKey: '',
    bot: { botId: 'bot-x', status: 'active' },
    ...over,
  };
}

describe('pushAlertNotification aibot 通道分流', () => {
  beforeEach(() => {
    resetWecomBotRateStateForTest();
    wecomCalls = [];
    aibotPushes = [];
    stubWecomFetch();
  });
  after(() => setWecomBotFetchForTest(null));

  it('pushChannel=aibot 且绑定激活:发 aibot 卡片 + webhook @ 腿双发', async () => {
    const user = {
      _id: USER_ID,
      pushChannel: 'aibot',
      wecomMentionMobile: '13800001111',
    };
    const binding = makeBinding({ webhookKey: '693a91f6-1111-2222-3333-444455556666' });
    const deps = {
      findActiveBindingByHotel: async (userId, hotelId) => {
        assert.equal(String(userId), USER_ID, '必须按 userId 限定,防多用户同店互串');
        assert.equal(hotelId, 'WYN123');
        return binding;
      },
      sendAibotAlertCard: async (b, payload) => stubAibotPush({ binding: b, payload }),
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, { minPrice: 388 }, deps);
    assert.equal(res.success, true);
    // aibot 腿:1 条告警卡片(推送上下文带 botId/chatid)
    assert.equal(aibotPushes.length, 1);
    assert.equal(aibotPushes[0].binding.chatid, 'CHAT-1');
    assert.equal(aibotPushes[0].binding.botId, 'bot-x');
    assert.match(aibotPushes[0].payload.content, /汉庭·郑州测试店/);
    // webhook 腿:1 条 @ 提醒
    assert.equal(wecomCalls.length, 1);
    assert.deepEqual(wecomCalls[0].body.text.mentioned_mobile_list, ['13800001111']);
  });

  it('pushChannel=aibot 但绑定 pending(群未激活):走 webhook 兜底单发', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot' };
    const binding = makeBinding({ chatid: '', status: 'pending', webhookKey: '693a91f6-1111-2222-3333-444455556666' });
    const deps = {
      findActiveBindingByHotel: async () => binding,
      sendAibotAlertCard: async () => { throw new Error('should not be called'); },
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, { minPrice: 388 }, deps);
    assert.equal(res.success, true);
    assert.equal(aibotPushes.length, 0, '未激活不得走 aibot 腿');
    assert.equal(wecomCalls.length, 1, 'webhook 兜底必须发出');
  });

  it('pushChannel=aibot 无任何绑定且无用户 webhook:skipped no_aibot_binding', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot' };
    const deps = {
      findActiveBindingByHotel: async () => null,
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, null, deps);
    assert.equal(res.success, false);
    assert.equal(res.skipped, 'no_aibot_binding');
    assert.equal(wecomCalls.length, 0);
    assert.equal(aibotPushes.length, 0);
  });

  it('pushChannel=aibot 无群绑定但配了用户级 webhook:回落用户级推送', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot', wecomBotKey: '693a91f6-aaaa-bbbb-cccc-444455556666' };
    const deps = {
      findActiveBindingByHotel: async () => null,
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, { minPrice: 388 }, deps);
    assert.equal(res.success, true, '无群绑定时不得漏通知,回落用户级 webhook');
    assert.equal(wecomCalls.length, 1);
  });

  it('aibot 腿失败但 webhook 腿成功:结果为部分成功(partial)', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot', wecomMentionMobile: '13800001111' };
    const binding = makeBinding({ webhookKey: '693a91f6-1111-2222-3333-444455556666' });
    const deps = {
      findActiveBindingByHotel: async () => binding,
      sendAibotAlertCard: async () => ({ ok: false, error: 'ws disconnected' }),
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, null, deps);
    assert.equal(res.success, true, 'webhook 腿成功即算触达');
    assert.equal(res.partial, true);
    assert.match(res.error, /aibot/);
  });

  it('绑定无 webhookKey:仅 aibot 腿,无 @ 提醒', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot', wecomMentionMobile: '13800001111' };
    const binding = makeBinding({ webhookKey: '' });
    const deps = {
      findActiveBindingByHotel: async () => binding,
      sendAibotAlertCard: async (b, payload) => stubAibotPush({ binding: b, payload }),
      sendWecomBotText: async () => { throw new Error('no webhook key path'); },
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, null, deps);
    assert.equal(res.success, true);
    assert.equal(aibotPushes.length, 1);
    assert.equal(wecomCalls.length, 0);
  });

  it('绑定存在但机器人不可用(botRef 悬空):双腿失败后回落用户级 webhook', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot', wecomBotKey: '693a91f6-aaaa-bbbb-cccc-444455556666' };
    const binding = makeBinding({ bot: null });
    const deps = {
      findActiveBindingByHotel: async () => binding,
      sendAibotAlertCard: async () => { throw new Error('should not be called: 机器人缺失'); },
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, null, deps);
    assert.equal(res.success, true);
    assert.equal(wecomCalls.length, 1, '机器人不可用时必须回落,避免告警静默丢失');
  });

  it('User pushChannel 枚举:aibot 是合法通道(模型层回归)', async () => {
    const { default: User } = await import('../src/models/User.mjs');
    const enumVals = User.schema.paths.pushChannel.enumValues;
    assert.ok(enumVals.includes('aibot'), 'User.pushChannel 必须支持 aibot');
  });
});