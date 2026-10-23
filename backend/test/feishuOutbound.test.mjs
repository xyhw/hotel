import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  sendFeishuUserText,
  sendFeishuUserMarkdown,
  formatForFeishuCard,
  buildFeishuCardContent,
  resetFeishuOutboundRateForTest,
  setFeishuOutboundFetchForTest,
} from '../src/feishu/outbound.mjs';
import { resetFeishuTokenCacheForTest, setFeishuTokenFetchForTest } from '../src/services/feishuTokenService.mjs';

let fetchCalls = [];
function mockFetch(impl) {
  fetchCalls = [];
  setFeishuOutboundFetchForTest(async (url, init) => {
    fetchCalls.push([url, init]);
    return impl(url, init);
  });
}

describe('feishu/outbound 单聊发送核心', () => {
  beforeEach(() => {
    resetFeishuOutboundRateForTest();
    resetFeishuTokenCacheForTest();
    fetchCalls = [];
  });

  it('sendFeishuUserText 发送纯文本单聊消息', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, msg: 'ok', data: { message_id: 'om_123' } }),
    }));

    const res = await sendFeishuUserText(
      { appId: 'cli_test', token: 't-mock-token', openId: 'ou_user1' },
      { content: '⚠️ 价格变动告警' },
    );

    assert.equal(res.ok, true);
    assert.equal(res.messageId, 'om_123');
    assert.equal(fetchCalls.length, 1);

    const [url, init] = fetchCalls[0];
    assert.match(url, /^https:\/\/open\.feishu\.cn\/open-apis\/im\/v1\/messages\?receive_id_type=open_id$/);
    assert.equal(init.headers.Authorization, 'Bearer t-mock-token');

    const body = JSON.parse(init.body);
    assert.equal(body.receive_id, 'ou_user1');
    assert.equal(body.msg_type, 'text');
    const innerContent = JSON.parse(body.content);
    assert.equal(innerContent.text, '⚠️ 价格变动告警');
  });

  it('未提供显式 token 时自动调用 feishuTokenService 换取', async () => {
    setFeishuTokenFetchForTest(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, msg: 'ok', tenant_access_token: 't-auto-generated', expire: 7200 }),
    }));
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, data: { message_id: 'om_456' } }),
    }));

    const res = await sendFeishuUserText(
      { appId: 'cli_auto', appSecret: 'sec_auto', openId: 'ou_user2' },
      { content: 'hello' },
    );
    assert.equal(res.ok, true);
    assert.equal(fetchCalls[0][1].headers.Authorization, 'Bearer t-auto-generated');
  });

  it('sendFeishuUserMarkdown 发送卡片消息，首行剥壳作标题，--- 分割线改写', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, data: { message_id: 'om_card1' } }),
    }));

    const content = [
      '**📊 采集播报：测试酒店**',
      '时间：2026-10-15',
      '- 大床房 ¥300',
      '---',
      '💡 建议跟进',
    ].join('\n');

    const res = await sendFeishuUserMarkdown(
      { appId: 'cli_card', token: 't-tok', openId: 'ou_card_user' },
      { content },
    );
    assert.equal(res.ok, true);

    const body = JSON.parse(fetchCalls[0][1].body);
    assert.equal(body.msg_type, 'interactive');

    const card = JSON.parse(body.content);
    assert.equal(card.schema, '2.0');
    assert.equal(card.header.title.content, '📊 采集播报：测试酒店');

    const mdElem = card.body.elements.find((e) => e.tag === 'markdown');
    assert.ok(mdElem);
    assert.ok(mdElem.content.includes('—————————'), '--- 分割线必须被改写为全角破折号');
    assert.ok(!mdElem.content.includes('**📊 采集播报：测试酒店**'), '正文不重复标题首行');
  });

  it('限流器：1 秒内超过 5 条被拒，不发网络请求', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, data: { message_id: 'om_ok' } }),
    }));

    const target = { appId: 'cli_rate', token: 't-tok', openId: 'ou_fast' };
    for (let i = 0; i < 5; i++) {
      const r = await sendFeishuUserText(target, { content: `msg-${i}` });
      assert.equal(r.ok, true);
    }
    assert.equal(fetchCalls.length, 5);

    // 第 6 次
    const blocked = await sendFeishuUserText(target, { content: 'msg-blocked' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /限流/);
    assert.equal(fetchCalls.length, 5, '限流后不得发出网络请求');
  });

  it('飞书返回 230020 频率限制错误码时正常返回错误文本', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 400,
      json: async () => ({ code: 230020, msg: 'frequency limit' }),
    }));

    const res = await sendFeishuUserText(
      { appId: 'cli_x', token: 't-tok', openId: 'ou_x' },
      { content: 'test' },
    );
    assert.equal(res.ok, false);
    assert.match(res.error, /230020/);
  });
});

describe('formatForFeishuCard & buildFeishuCardContent 辅助函数', () => {
  it('CRLF 归一化与 --- 改写', () => {
    const out = formatForFeishuCard('line1\r\n---\r\nline2');
    assert.ok(out.includes('—————————'));
    assert.ok(!out.includes('---'));
  });

  it('空文本兜底', () => {
    const card = buildFeishuCardContent({ content: '' });
    assert.equal(card.header.title.content, 'HotelRadar 通知');
    assert.ok(card.body.elements.length >= 1);
  });
});

// ---- sendFeishuUserImage 图片单聊发送（携程绑定二维码等）----
import { sendFeishuUserImage } from '../src/feishu/outbound.mjs';

describe('sendFeishuUserImage 图片单聊发送（两步：上传 → 发消息）', () => {
  beforeEach(() => {
    resetFeishuOutboundRateForTest();
    resetFeishuTokenCacheForTest();
    fetchCalls = [];
  });

  it('先上传 im/v1/images 拿 image_key，再以 msg_type=image 发送', async () => {
    mockFetch(async (url) => {
      if (url.includes('/im/v1/images')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ code: 0, msg: 'ok', data: { image_key: 'img_v2_abc123' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 0, msg: 'ok', data: { message_id: 'om_img_1' } }),
      };
    });

    const res = await sendFeishuUserImage(
      { appId: 'cli_test', token: 't-mock-token', openId: 'ou_user1' },
      { imageBase64: Buffer.from('fake-png-bytes').toString('base64') },
    );

    assert.equal(res.ok, true);
    assert.equal(res.messageId, 'om_img_1');
    assert.equal(fetchCalls.length, 2);

    const [upUrl] = fetchCalls[0];
    assert.match(upUrl, /^https:\/\/open\.feishu\.cn\/open-apis\/im\/v1\/images$/);
    const [, msgInit] = fetchCalls[1];
    const msgUrl = fetchCalls[1][0];
    assert.match(msgUrl, /\/im\/v1\/messages\?receive_id_type=open_id$/);
    const body = JSON.parse(msgInit.body);
    assert.equal(body.msg_type, 'image');
    assert.equal(JSON.parse(body.content).image_key, 'img_v2_abc123');
  });

  it('上传失败（非 0 code）→ 不发消息，直接返回错误', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 230001, msg: '图片格式不支持' }),
    }));

    const res = await sendFeishuUserImage(
      { appId: 'cli_test', token: 't-mock-token', openId: 'ou_user1' },
      { imageBase64: Buffer.from('x').toString('base64') },
    );
    assert.equal(res.ok, false);
    assert.match(res.error, /230001|上传图片失败/);
    assert.equal(fetchCalls.length, 1);
  });

  it('空 imageBase64 / 缺 openId → 参数守卫', async () => {
    const r1 = await sendFeishuUserImage({ token: 't' }, { imageBase64: 'abc' });
    assert.equal(r1.ok, false);
    const r2 = await sendFeishuUserImage({ openId: 'ou_1' }, {});
    assert.equal(r2.ok, false);
  });
});
