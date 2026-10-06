import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import { pushAlertNotification } from '../src/services/alertService.mjs';

const RULE = { metric: 'min_price', operator: 'lte', threshold: 300, severity: 'high', name: '价格预警' };
const LATEST = { hotelId: 'H1', hotelName: '甲店', minPrice: 280 };

function deps(overrides = {}) {
  const sent = { private: 0, group: 0 };
  return {
    sent,
    deps: {
      findActiveBindingByHotel: async () => null,
      findActiveIdentity: async () => ({ botId: 'bot-1', wecomUserid: 'wx-u1' }),
      sendAibotUserMsg: async () => { sent.private += 1; return { ok: true }; },
      sendWecomBotText: async () => { sent.group += 1; return { success: true }; },
      ...overrides,
    },
  };
}

describe('pushAlertNotification 新告警通道策略', () => {
  beforeEach(() => {});
  after(() => {});

  it('旧 pushChannel=wecom_bot 不会绕过全局私聊策略', async () => {
    const fx = deps();
    const user = { _id: 'u1', alertPushMode: 'private', pushChannel: 'wecom_bot', wecomBotKey: 'legacy' };
    const result = await pushAlertNotification(user, RULE, 280, LATEST, null, fx.deps);
    assert.equal(result.success, true);
    assert.deepEqual(fx.sent, { private: 1, group: 0 });
  });

  it('旧 alertPushMode=group 存量值兼容映射到新双通模式', async () => {
    const binding = { _id: 'b1', alertMode: null, webhookKey: 'store-key', bot: { label: '甲店助手' } };
    const fx = deps({ findActiveBindingByHotel: async () => binding });
    const result = await pushAlertNotification({ _id: 'u1', alertPushMode: 'group' }, RULE, 280, LATEST, null, fx.deps);
    assert.equal(result.success, true);
    assert.deepEqual(fx.sent, { private: 1, group: 1 });
  });

  it('仅私聊策略缺少配对身份时不把告警误记为送达', async () => {
    const fx = deps({ findActiveIdentity: async () => null });
    const result = await pushAlertNotification({ _id: 'u1', alertPushMode: 'private' }, RULE, 280, LATEST, null, fx.deps);
    assert.equal(result.success, false);
    assert.equal(result.skipped, 'no_private_identity');
    assert.equal(fx.sent.private, 0);
  });
});
