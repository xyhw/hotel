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
    _id: 'binding-1',
    userId: USER_ID,
    hotelId: 'WYN123',
    chatid: 'CHAT-1',
    status: 'active',
    webhookKey: '',
    bot: { botId: 'bot-x', status: 'active' },
    ...over,
  };
}

// 记录通道成败回写,供断言 lastError 红字
function withErrorRecorder(deps) {
  const writes = [];
  return {
    deps: {
      ...deps,
      recordBindingPushError: async (bindingId, message) => { writes.push({ bindingId, message }); },
    },
    writes,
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

  it('pushChannel=aibot 且配了 webhookKey:主通道单发,不补发 aibot 卡片(防同群双消息)', async () => {
    const user = {
      _id: USER_ID,
      pushChannel: 'aibot',
      wecomMentionMobile: '13800001111',
    };
    const binding = makeBinding({ webhookKey: '693a91f6-1111-2222-3333-444455556666' });
    const wired = withErrorRecorder({
      findActiveBindingByHotel: async (userId, hotelId) => {
        assert.equal(String(userId), USER_ID, '必须按 userId 限定,防多用户同店互串');
        assert.equal(hotelId, 'WYN123');
        return binding;
      },
      sendAibotAlertCard: async () => { throw new Error('webhook 成功后不得再发卡片'); },
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    });
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, { minPrice: 388 }, wired.deps);
    assert.equal(res.success, true);
    assert.equal(res.partial, undefined, '主通道成功应为完整成功,非 partial');
    assert.equal(wired.writes.length, 1);
    assert.equal(wired.writes[0].message, '', '主通道成功必须清掉历史红字');
    // webhook 腿:1 条告警(text + @手机号)即完成
    assert.equal(wecomCalls.length, 1);
    assert.deepEqual(wecomCalls[0].body.text.mentioned_mobile_list, ['13800001111']);
    assert.equal(aibotPushes.length, 0, 'webhook 成功后不得补发卡片');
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

  it('webhook 主通道失败 → aibot 卡片兑底:partial(主通道异常已兑底)', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot', wecomMentionMobile: '13800001111' };
    const binding = makeBinding({ webhookKey: '693a91f6-1111-2222-3333-444455556666' });
    // 本用例:群 webhook 请求失败(服务端 500)——覆盖桩仍需记录调用
    setWecomBotFetchForTest(async (url, init) => {
      wecomCalls.push({ url, body: JSON.parse(init.body) });
      return { ok: false, status: 500, json: async () => ({ errcode: 500, errmsg: 'server error' }) };
    });
    const wired = withErrorRecorder({
      findActiveBindingByHotel: async () => binding,
      sendAibotAlertCard: async (b, payload) => stubAibotPush({ binding: b, payload }),
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    });
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, null, wired.deps);
    assert.equal(res.success, true, '卡片兑底成功即算触达');
    assert.equal(res.partial, true, '主通道失败但兑底成功应标记 partial');
    assert.match(res.error, /webhook/);
    assert.equal(wired.writes.length, 1);
    assert.equal(wired.writes[0].bindingId, 'binding-1');
    assert.match(wired.writes[0].message, /errcode=500/, 'webhook 失败必须回写绑定红字');
    assert.equal(wecomCalls.length, 1);
    assert.equal(aibotPushes.length, 1, 'webhook 失败后必须补发卡片');
    assert.equal(aibotPushes[0].binding.chatid, 'CHAT-1');
  });

  it('webhookKey+激活群但 webhook 与 aibot 双败 → 回落用户级 webhook', async () => {
    const user = { _id: USER_ID, pushChannel: 'aibot', wecomBotKey: '693a91f6-aaaa-bbbb-cccc-444455556666' };
    const binding = makeBinding({ webhookKey: '693a91f6-1111-2222-3333-444455556666' });
    // 群 webhook(尾号 6666)失败,用户级(尾号 aaaa)成功——区分两条 key
    setWecomBotFetchForTest(async (url, init) => {
      wecomCalls.push({ url, body: JSON.parse(init.body) });
      if (String(url).includes('693a91f6-1111')) {
        return { ok: false, status: 500, json: async () => ({ errcode: 500, errmsg: 'server error' }) };
      }
      return { ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) };
    });
    const deps = {
      findActiveBindingByHotel: async () => binding,
      sendAibotAlertCard: async () => ({ ok: false, error: 'ws disconnected' }),
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 12.4, LATEST, null, deps);
    assert.equal(res.success, true, '双败后必须回落用户级,避免告警静默丢失');
    // 群 webhook 一次(失败) + 用户级 webhook 一次(成功) = 2 次
    assert.equal(wecomCalls.length, 2);
    assert.ok(String(wecomCalls[1].url).includes('693a91f6-aaaa'), '最后一次必须是用户级 webhook');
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