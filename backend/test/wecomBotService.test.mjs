import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  sendWecomBotText,
  sendWecomBotMarkdown,
  sendWecomBotImage,
  buildImagePayload,
  sendWecomBotTestMessage,
  classifyWecomBotError,
  buildWecomAlertContent,
  normalizeWecomBotKey,
  maskWecomBotKey,
  frontendUrl,
  WECOM_BOT_MAX_PER_MIN,
  resetWecomBotRateStateForTest,
} from '../src/services/wecomBotService.mjs';

// ---- fetch 打桩:不真发网络 ----
let fetchCalls = [];
let fetchImpl = null;
function mockFetch(impl) {
  fetchCalls = [];
  fetchImpl = async (url, init) => {
    fetchCalls.push([url, init]);
    return impl(url, init);
  };
}

describe('wecomBotService 发送核心', () => {
  beforeEach(() => resetWecomBotRateStateForTest());

  it('sendWecomBotText 发送 text 消息并携带 mentioned_mobile_list', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
    const res = await sendWecomBotText('key-abc', { content: '测试消息', mentionedMobileList: ['13800001111'] }, { fetchImpl });
    assert.equal(res.success, true);
    assert.equal(fetchCalls.length, 1);
    const [url, init] = fetchCalls[0];
    assert.match(url, /^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=key-abc$/);
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    assert.equal(body.msgtype, 'text');
    assert.equal(body.text.content, '测试消息');
    assert.deepEqual(body.text.mentioned_mobile_list, ['13800001111']);
  });

  it('sendWecomBotText 无手机号时不带 mentioned_mobile_list 字段', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
    await sendWecomBotText('key-abc', { content: 'x' }, { fetchImpl });
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.text.mentioned_mobile_list, undefined);
  });

  it('sendWecomBotMarkdown 发送 markdown 消息', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
    const res = await sendWecomBotMarkdown('key-abc', { content: '**价格告警**' }, { fetchImpl });
    assert.equal(res.success, true);
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.msgtype, 'markdown');
    assert.equal(body.markdown.content, '**价格告警**');
  });

  it('sendWecomBotTestMessage 发送绑定测试文案', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
    const res = await sendWecomBotTestMessage('key-abc', { nickname: '测试员' }, { fetchImpl });
    assert.equal(res.success, true);
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.match(body.text.content, /绑定成功/);
    assert.match(body.text.content, /测试员/);
  });

  it('errcode 9499 分类为 invalid_key', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 9499, errmsg: 'invalid webhook url' }) }));
    const res = await sendWecomBotText('key-bad', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'invalid_key');
  });

  it('errcode 45002 / HTTP 450 分类为 rate_limited', async () => {
    mockFetch(async () => ({ ok: false, status: 450, json: async () => ({ errcode: 45002, errmsg: 'api freq out of limit' }) }));
    const res = await sendWecomBotText('key-x', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'rate_limited');
  });

  it('其他业务错误码分类为 api_error 并带 errcode 信息', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 40001, errmsg: 'auth fail' }) }));
    const res = await sendWecomBotText('key-x', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'api_error');
    assert.match(res.error, /40001/);
  });

  it('网络异常分类为 network_error', async () => {
    mockFetch(async () => { throw new Error('connect ECONNREFUSED'); });
    const res = await sendWecomBotText('key-x', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'network_error');
  });

  it('非 JSON 响应分类为 bad_response', async () => {
    mockFetch(async () => ({
      ok: false, status: 502, json: async () => { throw new Error('not json'); },
    }));
    const res = await sendWecomBotText('key-x', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'bad_response');
  });

  it('空 key 直接拒绝,不发网络请求', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0 }) }));
    const res = await sendWecomBotText('', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'invalid_key');
    assert.equal(fetchCalls.length, 0);
  });

  it('限流器:同 key 第 21 次在 60s 窗口内被拒,不发出网络请求', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0 }) }));
    let okCount = 0;
    for (let i = 0; i < 21; i++) {
      const res = await sendWecomBotText('key-rl', { content: `msg-${i}` }, { fetchImpl });
      if (res.success) okCount++;
    }
    assert.equal(okCount, WECOM_BOT_MAX_PER_MIN);
    assert.equal(fetchCalls.length, WECOM_BOT_MAX_PER_MIN);
  });

  it('限流器:不同 key 互不影响', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0 }) }));
    for (let i = 0; i < 5; i++) {
      const r1 = await sendWecomBotText('key-a', { content: 'x' }, { fetchImpl });
      const r2 = await sendWecomBotText('key-b', { content: 'x' }, { fetchImpl });
      assert.equal(r1.success, true);
      assert.equal(r2.success, true);
    }
  });
});

describe('classifyWecomBotError', () => {
  it('9499/9300/invalid webhook url → invalid_key', () => {
    assert.equal(classifyWecomBotError(200, { errcode: 9499 }), 'invalid_key');
    assert.equal(classifyWecomBotError(200, { errcode: 9300 }), 'invalid_key');
    assert.equal(classifyWecomBotError(200, { errcode: 0, errmsg: 'Invalid webhook url' }), 'invalid_key');
  });

  it('HTTP 450 / errcode 45002 / 45009 → rate_limited', () => {
    assert.equal(classifyWecomBotError(450, { errcode: 45002 }), 'rate_limited');
    assert.equal(classifyWecomBotError(200, { errcode: 45002 }), 'rate_limited');
    assert.equal(classifyWecomBotError(200, { errcode: 45009 }), 'rate_limited');
  });

  it('其他非零 errcode → api_error', () => {
    assert.equal(classifyWecomBotError(200, { errcode: 40001 }), 'api_error');
  });

  it('非 200 且无 errcode → http_error', () => {
    assert.equal(classifyWecomBotError(500, { errcode: 0 }), 'http_error');
  });

  it('errcode 0 → unknown(发送层按 success 处理)', () => {
    assert.equal(classifyWecomBotError(200, { errcode: 0 }), 'unknown');
  });
});

describe('buildWecomAlertContent 告警文案构造', () => {
  it('拼出带严重度 emoji、标题、详情、链接的完整文案', () => {
    const content = buildWecomAlertContent({
      type: 'price_change',
      severity: 'high',
      title: '汉庭·郑州店 最低价上涨 12%',
      detail: '最低价 ¥388 → ¥434',
      actionUrl: '/hotel/WYN123',
    });
    assert.match(content, /🔴/);
    assert.match(content, /【价格告警】/);
    assert.match(content, /汉庭·郑州店 最低价上涨 12%/);
    assert.match(content, /¥388 → ¥434/);
    assert.match(content, /\/hotel\/WYN123/);
  });

  it('无 detail/actionUrl 时只出标题两行', () => {
    const content = buildWecomAlertContent({
      type: 'stock_low',
      severity: 'low',
      title: '紧张房型仅剩 2 间',
    });
    const lines = content.split('\n');
    assert.equal(lines.length, 2);
    assert.match(content, /🟢【库存告警】/);
  });

  it('未知 type 落到系统告警,未知 severity 落到黄灯', () => {
    const content = buildWecomAlertContent({
      type: 'whatever_new_type',
      severity: 'critical',
      title: 'X',
    });
    assert.match(content, /🟡【系统告警】/);
  });
});

describe('key 归一化与脱敏', () => {
  it('接受完整 webhook URL,提取出纯 key', () => {
    const { error, key } = normalizeWecomBotKey('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=693a91f6-1111-2222-3333-444455556666');
    assert.equal(error, null);
    assert.equal(key, '693a91f6-1111-2222-3333-444455556666');
  });

  it('接受纯 key 形态', () => {
    const { error, key } = normalizeWecomBotKey('693a91f6-1111-2222-3333-444455556666');
    assert.equal(error, null);
    assert.equal(key, '693a91f6-1111-2222-3333-444455556666');
  });

  it('容忍 URL 前后空白', () => {
    const { error, key } = normalizeWecomBotKey('  693a91f6-1111-2222-3333-444455556666  ');
    assert.equal(error, null);
    assert.equal(key, '693a91f6-1111-2222-3333-444455556666');
  });

  it('空串归一化为空 key(代表解绑)', () => {
    const { error, key } = normalizeWecomBotKey('');
    assert.equal(error, null);
    assert.equal(key, '');
  });

  it('非 uuid 形态报格式错误', () => {
    const { error } = normalizeWecomBotKey('i-am-not-a-uuid');
    assert.match(error, /格式/);
  });

  it('maskWecomBotKey 保留首尾 4 位', () => {
    assert.equal(maskWecomBotKey('693a91f6-1111-2222-3333-444455556666'), '693a****6666');
    assert.equal(maskWecomBotKey(''), '');
  });
});

describe('frontendUrl', () => {
  it('相对路径拼 H5_BASE_URL 前缀', () => {
    process.env.H5_BASE_URL = 'https://h5.example.com';
    assert.equal(frontendUrl('/hotel/WYN123'), 'https://h5.example.com/hotel/WYN123');
    delete process.env.H5_BASE_URL;
  });

  it('已是完整 URL 原样返回', () => {
    assert.equal(frontendUrl('https://x.com/y'), 'https://x.com/y');
  });

  it('未配置 H5_BASE_URL 时用本地默认值', () => {
    delete process.env.H5_BASE_URL;
    assert.equal(frontendUrl('/a'), 'http://localhost:5173/a');
  });
});

describe('sendWecomBotImage / buildImagePayload', () => {
  beforeEach(() => resetWecomBotRateStateForTest());

  it('buildImagePayload 从 buffer 生成 base64 + md5', () => {
    const buf = Buffer.from('qr-image-bytes');
    const payload = buildImagePayload(buf);
    assert.equal(payload.base64, Buffer.from('qr-image-bytes').toString('base64'));
    assert.match(payload.md5, /^[0-9a-f]{32}$/);
    assert.equal(payload.md5.length, 32);
  });

  it('buildImagePayload 透传合法 { base64, md5 }', () => {
    const input = { base64: 'QUJD', md5: 'a'.repeat(32) };
    assert.deepEqual(buildImagePayload(input), input);
  });

  it('buildImagePayload 拒绝非法输入', () => {
    assert.equal(buildImagePayload(null), null);
    assert.equal(buildImagePayload({ base64: '' }), null);
    assert.equal(buildImagePayload({ base64: 'QUJD', md5: 'bad-md5' }), null);
  });

  it('sendWecomBotImage 发送 image 消息并携带 base64+md5', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
    const buf = Buffer.from('qr');
    const res = await sendWecomBotImage('key-abc', buf, { fetchImpl });
    assert.equal(res.success, true);
    assert.equal(fetchCalls.length, 1);
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.msgtype, 'image');
    assert.equal(body.image.base64, Buffer.from('qr').toString('base64'));
    assert.match(body.image.md5, /^[0-9a-f]{32}$/);
  });

  it('sendWecomBotImage 非法载荷返回 bad_payload 不发请求', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0 }) }));
    const res = await sendWecomBotImage('key-abc', { base64: 'x', md5: 'zz' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'bad_payload');
    assert.equal(fetchCalls.length, 0);
  });
});
