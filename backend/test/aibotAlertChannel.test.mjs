import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import { pushAlertNotification } from '../src/services/alertService.mjs';
import { setWecomBotFetchForTest, resetWecomBotRateStateForTest } from '../src/services/wecomBotService.mjs';

const PRICE_RULE = { metric: 'price_change_pct', operator: 'gte', threshold: 5, severity: 'high', name: '价格波动提醒' };
const LATEST = { hotelId: 'WYN123', hotelName: '汉庭·郑州测试店', minPrice: 434, rooms: [{ name: '大床房', minPrice: 434 }] };
const USER_ID = 'u-1';
const ACTIVE_IDENTITY = { botId: 'bot-x', wecomUserid: 'wx-u1' };
const webhookKey = '693a91f6-1111-2222-3333-444455556666';

function makeBinding(overrides = {}) {
  return {
    _id: 'binding-1',
    userId: USER_ID,
    hotelId: LATEST.hotelId,
    chatid: 'CHAT-1',
    status: 'active',
    webhookKey,
    alertMode: null,
    bot: { botId: 'bot-x', label: '郑州门店助手', status: 'active' },
    ...overrides,
  };
}

function makeDeps(binding, sent, overrides = {}) {
  return {
    findActiveBindingByHotel: async () => binding,
    findActiveIdentity: async () => ACTIVE_IDENTITY,
    sendWecomBotText: async (key, payload) => {
      sent.push({ channel: 'group', key, payload });
      return { success: true };
    },
    sendAibotUserMsg: async (target, payload) => {
      sent.push({ channel: 'private', target, payload });
      return { ok: true };
    },
    recordBindingPushError: async () => {},
    ...overrides,
  };
}

describe('pushAlertNotification 全局及逐店策略', () => {
  beforeEach(() => {
    resetWecomBotRateStateForTest();
    setWecomBotFetchForTest(null);
  });
  after(() => setWecomBotFetchForTest(null));

  it('仅私聊不发送门店群消息', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'private' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding(), sent),
    );
    assert.equal(res.success, true);
    assert.deepEqual(sent.map((item) => item.channel), ['private']);
  });

  it('双通道发送本店 webhook 与私聊，群文案为纯通知语义（无互动引导）', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'both' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding(), sent),
    );
    assert.equal(res.success, true);
    assert.deepEqual(sent.map((item) => item.channel), ['group', 'private']);
    assert.equal(sent[0].key, webhookKey);
    // 2026-11-05 告警纯通知化：群文案不再引导 @机器人 互动
    assert.doesNotMatch(sent[0].payload.content, /需要与系统互动/);
    assert.match(sent[0].payload.content, /H5 网页版/, '统一改为 H5 查看引导');
  });

  it('逐店 private 覆盖全局 both', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'both' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding({ alertMode: 'private' }), sent),
    );
    assert.equal(res.success, true);
    assert.deepEqual(sent.map((item) => item.channel), ['private']);
  });

  it('逐店 both 覆盖全局 private', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'private' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding({ alertMode: 'both' }), sent),
    );
    assert.equal(res.success, true);
    assert.deepEqual(sent.map((item) => item.channel), ['group', 'private']);
  });

  it('群未配置 webhook 时以私聊送达', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'both' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding({ webhookKey: '' }), sent),
    );
    assert.equal(res.success, true);
    assert.equal(res.partial, true);
    assert.deepEqual(sent.map((item) => item.channel), ['private']);
  });

  it('群 webhook 失败时由私聊兜底', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'both' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding(), sent, {
        sendWecomBotText: async (key, payload) => {
          sent.push({ channel: 'group', key, payload });
          return { success: false, error: 'group down' };
        },
      }),
    );
    assert.equal(res.success, true);
    assert.equal(res.partial, true);
    assert.deepEqual(sent.map((item) => item.channel), ['group', 'private']);
  });

  it('缺少私聊配对身份时不把失败误报为送达', async () => {
    const sent = [];
    const res = await pushAlertNotification(
      { _id: USER_ID, alertPushMode: 'both' }, PRICE_RULE, 12, LATEST, null,
      makeDeps(makeBinding(), sent, { findActiveIdentity: async () => null }),
    );
    assert.equal(res.success, false);
    assert.equal(res.skipped, 'no_private_identity');
    assert.deepEqual(sent, []);
  });
});
