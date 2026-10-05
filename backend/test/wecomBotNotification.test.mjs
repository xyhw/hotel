import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import { pushAlertNotification } from '../src/services/alertService.mjs';
import { setWecomBotFetchForTest, resetWecomBotRateStateForTest, buildWecomAlertContent } from '../src/services/wecomBotService.mjs';
import * as wecomBot from '../src/services/wecomBotService.mjs';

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

  it('pushChannel 为空且无任何企微通道:不打扰,回落旧微信模板(no_openid 则 skip)', async () => {
    const user = { _id: 'u-none', pushChannel: null, wechatOpenId: '', openid: '', wecomBotKey: '' };
    const deps = { findActiveBindingByHotel: async () => null };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null, deps);
    assert.equal(res.success, false);
    // T5 起无任何可用通道(无群绑定/无身份/无 webhook)统一 skipped=no_channel
    assert.equal(res.skipped, 'no_channel');
    assert.equal(wecomCalls.length, 0);
  });

  it('pushChannel 为空但酒店群已就绪:默认走企微群通知', async () => {
    const user = { _id: 'u-ready', pushChannel: null, wechatOpenId: 'openid-real' };
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b1', hotelId: 'WYN123', status: 'pending', webhookKey: '693a91f6-1111-2222-3333-444455556666', bot: null,
      }),
      sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null, deps);
    assert.equal(res.success, true, '默认必须推群,不再被微信模板腿静默吃掉');
    assert.equal(wecomCalls.length, 1);
  });

  it('pushChannel=app:用户显式关闭群推送,纯应用内展示静默跳过', async () => {
    const user = { pushChannel: 'app', wechatOpenId: '', openid: '', wecomBotKey: '693a91f6-1111-2222-3333-444455556666' };
    const res = await pushAlertNotification(user, PRICE_RULE, 8.5, LATEST, null);
    assert.equal(res.success, false);
    assert.equal(res.skipped, 'app_only');
    assert.equal(wecomCalls.length, 0);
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

  it('min_price 映射为价格告警文案', async () => {
    const user = {
      pushChannel: 'wecom_bot',
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
    };
    const rule = { metric: 'min_price', operator: 'lte', threshold: 300, severity: 'medium', name: '低价提醒' };
    const res = await pushAlertNotification(user, rule, 280, LATEST, null);
    assert.equal(res.success, true);
    assert.match(wecomCalls[0].body.text.content, /价格告警/);
    assert.doesNotMatch(wecomCalls[0].body.text.content, /系统告警/);
  });
});

describe('buildWecomAlertContent 拆行排版', () => {
  it('多指标 detail 以「 / 」分隔时拆行展示,不再挤成一坨', () => {
    const content = buildWecomAlertContent({
      type: 'price_change',
      severity: 'high',
      title: '价格波动提醒',
      detail: '汉庭·郑州测试店 / 价格变动幅度 >= 5 / 当前值 12.4% / 最低价 ¥434 / 前值 ¥388',
      actionUrl: '/hotel/WYN123',
    });
    const lines = content.split('\n');
    assert.equal(lines[0], '🔴【价格告警】');
    assert.equal(lines[1], '价格波动提醒');
    assert.match(lines[2], /📊 汉庭·郑州测试店/, '首指标行带 📊 前缀');
    // 每个指标占一行(此前拼成一行长串导致群内错乱)
    assert.equal(lines.filter((l) => /^　 /.test(l)).length, 4, '其余 4 个指标应各自成行(全角空格缩进)');
    assert.match(lines.find((l) => /当前值/.test(l)), /^　 /, '后续指标行应用全角空格缩进');
    assert.match(content, /前值 ¥388/);
    assert.match(content, /前往查看/);
  });

  it('单指标 detail 保持原样一行', () => {
    const content = buildWecomAlertContent({
      type: 'stock_low',
      severity: 'medium',
      title: '库存紧张',
      detail: '紧张房型数 <= 3,当前 2 间',
    });
    assert.match(content, /📊 紧张房型数 <= 3,当前 2 间/);
    assert.doesNotMatch(content, /\n　 /, '单指标不应拆出缩进行');
  });

  it('text 消息不使用 markdown 语法(无 ** 加粗、无 --- 分割线)', () => {
    const content = buildWecomAlertContent({
      type: 'price_change',
      severity: 'high',
      title: '价格波动提醒',
      detail: '汉庭·郑州测试店 / 价格变动幅度 >= 5 / 当前值 12.4%',
      actionUrl: '/hotel/WYN123',
    });
    assert.doesNotMatch(content, /\*\*/, 'text 消息不渲染 markdown,不应有 **');
    assert.doesNotMatch(content, /\n---\n/, 'text 消息不应有 markdown 分割线');
  });
});
