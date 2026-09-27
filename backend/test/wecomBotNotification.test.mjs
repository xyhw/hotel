import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import { pushAlertNotification } from '../src/services/alertService.mjs';
import { setWecomBotFetchForTest, resetWecomBotRateStateForTest } from '../src/services/wecomBotService.mjs';

// ---- fetch 打桩:记录企微 webhook 调用,不真发网络 ----
let wecomCalls = [];
function stubWecomFetch(impl) {
  setWecomBotFetchForTest(async (url, init) => {
    wecomCalls.push({ url, body: JSON.parse(init.body) });
    return impl ? impl(url, init) : { ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) };
  });
}

const PRICE_RULE = { metric: 'price_change_pct', operator: 'gte', threshold: 5, severity: 'high', name: '价格波动' };
const LATEST = {
  hotelId: 'WYN123',
  hotelName: '汉庭·郑州测试店',
  minPrice: 434,
  rooms: [{ name: '大床房', minPrice: 434 }],
};

describe('pushAlertNotification 通道分流', () => {
  beforeEach(() => {
    resetWecomBotRateStateForTest();
    wecomCalls = [];
    stubWecomFetch();
  });
  after(() => setWecomBotFetchForTest(null));

  it('pushChannel=wecom_bot 且 key 绑定:走企微通道,消息含酒店名与@手机号', async () => {
    const user = {
      pushChannel: 'wecom_bot',
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
      wecomMentionMobile: '13800001111',
      wechatOpenId: 'legacy-openid',
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, { minPrice: 388 });
    assert.equal(res.success, true);
    assert.equal(wecomCalls.length, 1);
    const body = wecomCalls[0].body;
    assert.equal(body.msgtype, 'text');
    assert.match(body.text.content, /汉庭·郑州测试店/);
    assert.match(body.text.content, /价格/);
    assert.deepEqual(body.text.mentioned_mobile_list, ['13800001111']);
  });

  it('pushChannel=wecom_bot 且 key 绑定:库存告警映射库存文案', async () => {
    const user = {
      pushChannel: 'wecom_bot',
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
    };
    const rule = { metric: 'low_stock_count', operator: 'lte', threshold: 3, severity: 'high', name: '库存紧张' };
    const res = await pushAlertNotification(user, rule, 2, LATEST, null);
    assert.equal(res.success, true);
    assert.match(wecomCalls[0].body.text.content, /库存告警/);
  });

  it('pushChannel=wecom_bot 但 key 为空:skipped no_wecom_key,不算 failed', async () => {
    const user = { pushChannel: 'wecom_bot', wecomBotKey: '' };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null);
    assert.equal(res.success, false);
    assert.equal(res.skipped, 'no_wecom_key');
    assert.equal(wecomCalls.length, 0);
  });

  it('pushChannel 为空:保持旧行为,走微信模板分支(no_openid 则 skip)', async () => {
    const user = { pushChannel: null, wechatOpenId: '', openid: '' };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null);
    assert.equal(res.success, false);
    assert.equal(res.skipped, 'no_openid');
    assert.equal(wecomCalls.length, 0);
  });

  it('pushChannel 为空但用户绑定微信模板:不触企微通道(回归保护)', async () => {
    const user = { pushChannel: null, wechatOpenId: 'openid-real' };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null);
    // 旧行为:走 wechatMp.sendPriceAlertMessage,模板未配置时 skipped template_not_configured
    assert.equal(wecomCalls.length, 0);
    assert.equal(res.success, false);
  });

  it('wecom_bot 发送失败(key 失效):透传 errorType=invalid_key', async () => {
    stubWecomFetch(() => ({ ok: true, status: 200, json: async () => ({ errcode: 9499, errmsg: 'invalid webhook url' }) }));
    const user = {
      pushChannel: 'wecom_bot',
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null);
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'invalid_key');
  });

  it('无 metric 映射的自定义规则:企微通道仍发送 custom 系统告警文案', async () => {
    const user = {
      pushChannel: 'wecom_bot',
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
    };
    const rule = { metric: 'min_price', operator: 'lte', threshold: 300, severity: 'medium', name: '低价提醒' };
    const res = await pushAlertNotification(user, rule, 280, LATEST, null);
    assert.equal(res.success, true);
    assert.match(wecomCalls[0].body.text.content, /系统告警/);
  });
});
