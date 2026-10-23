import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  sendFeishuText,
  sendFeishuMarkdown,
  buildFeishuCardPayload,
  buildFeishuSign,
  classifyFeishuError,
  normalizeFeishuKey,
  maskFeishuKey,
  sendFeishuTestMessage,
  formatForFeishu,
  FEISHU_BOT_MAX_PER_MIN,
  resetFeishuBotRateStateForTest,
} from '../src/services/feishuBotService.mjs';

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

describe('feishuBotService 发送核心', () => {
  beforeEach(() => resetFeishuBotRateStateForTest());

  it('sendFeishuText 发送 text 消息到 hook 地址', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0, msg: 'success' }) }));
    const res = await sendFeishuText('tok-abcdef123456', { content: '测试消息' }, { fetchImpl });
    assert.equal(res.success, true);
    assert.equal(fetchCalls.length, 1);
    const [url, init] = fetchCalls[0];
    assert.match(url, /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/tok-abcdef123456$/);
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    assert.equal(body.msg_type, 'text');
    assert.equal(body.content.text, '测试消息');
  });

  it('无签名密钥时请求体不带 timestamp/sign 字段', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    await sendFeishuText('tok-abcdef123456', { content: 'x' }, { fetchImpl });
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.timestamp, undefined);
    assert.equal(body.sign, undefined);
  });

  it('带签名密钥时请求体携带秒级 timestamp 与 HmacSHA256 签名', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    await sendFeishuText('tok-abcdef123456', { content: 'x', secret: 'my-secret' }, { fetchImpl });
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.match(String(body.timestamp), /^\d{10}$/);
    assert.ok(typeof body.sign === 'string' && body.sign.length > 0);
    // 签名可复算验证:HmacSHA256(key = timestamp + "\n" + secret, data = "") → base64
    const expected = buildFeishuSign('my-secret', Number(body.timestamp));
    assert.equal(body.sign, expected);
  });

  it('buildFeishuSign:官方算法 HmacSHA256(timestamp\\nsecret, "") base64', () => {
    // 与官方 Java 示例同构:secret=demo, timestamp=1599360473
    const sign = buildFeishuSign('demo', 1599360473);
    assert.ok(sign.length > 0);
    // 同参数签名稳定,不同参数不同
    assert.equal(sign, buildFeishuSign('demo', 1599360473));
    assert.notEqual(sign, buildFeishuSign('demo2', 1599360473));
    assert.notEqual(sign, buildFeishuSign('demo', 1599360474));
  });

  it('code 非 0 返回失败且错误信息带飞书提示', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 9499, msg: 'Bad Request' }) }));
    const res = await sendFeishuText('tok-bad', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'invalid_key');
    assert.match(res.error, /9499/);
  });

  it('限流器:同 token 第 101 次在 60s 窗口内被拒,不发出网络请求', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    let sent = 0;
    for (let i = 0; i < FEISHU_BOT_MAX_PER_MIN; i++) {
      const r = await sendFeishuText('tok-rate', { content: 'x' }, { fetchImpl });
      if (r.success) sent++;
    }
    assert.equal(sent, FEISHU_BOT_MAX_PER_MIN);
    const blocked = await sendFeishuText('tok-rate', { content: 'x' }, { fetchImpl });
    assert.equal(blocked.success, false);
    assert.equal(blocked.errorType, 'rate_limited');
    assert.equal(fetchCalls.length, FEISHU_BOT_MAX_PER_MIN, '被限流后不再发请求');
  });

  it('限流器:不同 token 互不影响', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    for (let i = 0; i < FEISHU_BOT_MAX_PER_MIN; i++) {
      await sendFeishuText('tok-a', { content: 'x' }, { fetchImpl });
    }
    const other = await sendFeishuText('tok-b', { content: 'x' }, { fetchImpl });
    assert.equal(other.success, true);
  });

  it('空 token 直接拒绝,不发网络请求', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    const res = await sendFeishuText('', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'invalid_key');
    assert.equal(fetchCalls.length, 0);
  });

  it('网络异常分类为 network_error', async () => {
    mockFetch(async () => {
      throw new Error('socket hang up');
    });
    const res = await sendFeishuText('tok-x1', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'network_error');
  });

  it('非 JSON 响应分类为 bad_response', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }));
    const res = await sendFeishuText('tok-x2', { content: 'x' }, { fetchImpl });
    assert.equal(res.success, false);
    assert.equal(res.errorType, 'bad_response');
  });
});

describe('sendFeishuMarkdown 卡片消息', () => {
  beforeEach(() => resetFeishuBotRateStateForTest());

  it('markdown 转 interactive 卡片:首行作标题并剥壳,正文进 markdown element', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    const content = [
      '**📊 酒店采集播报**',
      '🕐 2026-10-12',
      '- 最低 ¥300',
      '---',
      '🤖 尾部引导',
    ].join('\n');
    const res = await sendFeishuMarkdown('tok-m1', { content }, { fetchImpl });
    assert.equal(res.success, true);
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.msg_type, 'interactive');
    assert.equal(body.card.schema, '2.0');
    assert.equal(body.card.header.title.content, '📊 酒店采集播报');
    const md = body.card.body.elements.find((e) => e.tag === 'markdown');
    assert.ok(md, '卡片 body 应含 markdown element');
    assert.ok(!md.content.includes('**📊 酒店采集播报**'), '正文不重复标题行');
    assert.ok(md.content.includes('🤖 尾部引导'));
  });

  it('buildFeishuCardPayload:--- 分割线改写为全角破折号,加粗保留', () => {
    const payload = buildFeishuCardPayload({ content: '标题甲\n---\n**加粗**' });
    const md = payload.card.body.elements[0].content;
    assert.ok(md.includes('—————————'), '--- 分割线被改写');
    assert.ok(md.includes('**加粗**'), '加粗语法保留(飞书卡片 markdown 支持)');
    assert.ok(!md.includes('\n---\n'), '不再有裸 --- 分割线');
  });

  it('buildFeishuCardPayload:显式 title 优先生效', () => {
    const payload = buildFeishuCardPayload({ content: '首行内容\n正文', title: '自定义标题' });
    assert.equal(payload.card.header.title.content, '自定义标题');
    const md = payload.card.body.elements[0].content;
    assert.ok(md.includes('首行内容'), '显式标题时正文保留首行');
  });

  it('buildFeishuCardPayload:空内容不抛异常,正文回落到标题', () => {
    const payload = buildFeishuCardPayload({ content: '' });
    assert.equal(payload.msg_type, 'interactive');
    assert.ok(payload.card.body.elements.length >= 1);
  });
});

describe('classifyFeishuError', () => {
  it('9499 → invalid_key;19021/19022/19024/11232 各归其位;其余 → api_error', () => {
    assert.equal(classifyFeishuError(200, { code: 9499 }), 'invalid_key');
    assert.equal(classifyFeishuError(200, { code: 19021 }), 'sign_error');
    assert.equal(classifyFeishuError(200, { code: 19022 }), 'ip_not_allowed');
    assert.equal(classifyFeishuError(200, { code: 19024 }), 'keyword_missing');
    assert.equal(classifyFeishuError(200, { code: 11232 }), 'rate_limited');
    assert.equal(classifyFeishuError(200, { code: 99999, msg: 'x' }), 'api_error');
    assert.equal(classifyFeishuError(500, {}), 'http_error');
    assert.equal(classifyFeishuError(200, {}), 'unknown');
  });
});

describe('formatForFeishu', () => {
  it('--- 分割线改写,其余透传,CRLF 归一', () => {
    const out = formatForFeishu('a\r\n---\nb');
    assert.ok(out.includes('—————————'));
    assert.ok(!out.includes('---'));
    assert.ok(!out.includes('\r'), 'CRLF 必须归一为 LF');
    assert.equal(out, 'a\n—————————\nb');
  });
});

describe('key 归一化与脱敏', () => {
  it('接受完整 webhook 地址,提取出纯 token', () => {
    const { error, key } = normalizeFeishuKey('https://open.feishu.cn/open-apis/bot/v2/hook/abcdef1234567890');
    assert.equal(error, null);
    assert.equal(key, 'abcdef1234567890');
  });

  it('接受纯 token 形态', () => {
    const { error, key } = normalizeFeishuKey('  abcdef1234567890  ');
    assert.equal(error, null);
    assert.equal(key, 'abcdef1234567890');
  });

  it('国际版 larksuite 域名同样接受', () => {
    const { error, key } = normalizeFeishuKey('https://open.larksuite.com/open-apis/bot/v2/hook/tok1234567890');
    assert.equal(error, null);
    assert.equal(key, 'tok1234567890');
  });

  it('空串归一化为空 key(代表解绑)', () => {
    const { error, key } = normalizeFeishuKey('  ');
    assert.equal(error, null);
    assert.equal(key, '');
  });

  it('非飞书域名报格式错误', () => {
    const { error } = normalizeFeishuKey('https://evil.example.com/open-apis/bot/v2/hook/tok1234567890');
    assert.ok(error);
  });

  it('token 过短报格式错误', () => {
    const { error } = normalizeFeishuKey('short');
    assert.ok(error);
  });

  it('maskFeishuKey 保留首尾 4 位', () => {
    assert.equal(maskFeishuKey('abcdefgh12345678'), 'abcd****5678');
    assert.equal(maskFeishuKey('12345678'), '****');
    assert.equal(maskFeishuKey(''), '');
  });
});

describe('sendFeishuTestMessage 绑定测试文案', () => {
  beforeEach(() => resetFeishuBotRateStateForTest());

  it('发送含门店名的配置成功文案', async () => {
    mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) }));
    const res = await sendFeishuTestMessage('tok-t1', { hotelName: '测试酒店' }, { fetchImpl });
    assert.equal(res.success, true);
    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.msg_type, 'text');
    assert.ok(body.content.text.includes('飞书群通知配置成功'));
    assert.ok(body.content.text.includes('测试酒店'));
    assert.ok(body.content.text.includes('价格/库存告警'));
  });
});
