import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// 推送桥 + 出站函数（经桥）。
// 背景：企微长连接是单例，只活在 hotelradar-aibot 守护进程里；
// backend 进程没有连接，必须经 127.0.0.1:3011 HTTP 把推送委托给 daemon。
// 这里真起 HTTP 桥 + 假连接池，验证「消息构造正确 + 走池取对连接 + 错误语义」。
import { startBridge } from '../src/aibot/bridge.mjs';
import {
  sendViaBridge,
  sendAibotMarkdown,
  sendAibotUserMsg,
  sendAibotUserImageMsg,
  sendAibotAlertCard,
  buildAlertCardPayload,
} from '../src/aibot/outbound.mjs';

// 假连接池：只有 get/add，等价于真 pool 的出站接口
function makeFakePool() {
  const sent = [];
  const clients = new Map();
  return {
    sent,
    get(botId) { return clients.get(botId) || null; },
    add(botId, client) { clients.set(botId, client); },
  };
}

// 假 WS 客户端：sendMessage 记录调用并回 errcode
function fakeClient(sent, errcode = 0) {
  return {
    alive: true,
    sendMessage: async (target, body) => {
      sent.push({ target, body });
      return errcode === 0 ? { errcode: 0 } : { errcode, errmsg: 'mock fail' };
    },
  };
}

// 起桥并把端口注入 env（sendViaBridge 每次调用读 env）
async function bootWithBridge(pool) {
  const server = await startBridge({ pool, port: 0 });
  const oldPort = process.env.AIBOT_BRIDGE_PORT;
  process.env.AIBOT_BRIDGE_PORT = String(server.address().port);
  return {
    server,
    restore() {
      if (oldPort === undefined) delete process.env.AIBOT_BRIDGE_PORT;
      else process.env.AIBOT_BRIDGE_PORT = oldPort;
    },
  };
}

describe('推送桥 startBridge', () => {
  let boot; let pool;

  beforeEach(async () => {
    pool = makeFakePool();
    boot = await bootWithBridge(pool);
  });
  afterEach(async () => {
    await new Promise((r) => boot.server.close(r));
    boot.restore();
  });

  it('POST /push 转发到 pool 连接的 sendMessage 并返回 ok:true', async () => {
    pool.add('bot-raw-1', fakeClient(pool.sent));
    const r = await sendViaBridge('bot-raw-1', 'chatid-x', '**hello**');
    assert.equal(r.ok, true);
    assert.equal(pool.sent.length, 1);
    assert.equal(pool.sent[0].target, 'chatid-x');
    assert.deepEqual(pool.sent[0].body, {
      msgtype: 'markdown',
      markdown: { content: '**hello**' },
    });
  });

  it('连接不存在 → ok:false 且不抛异常', async () => {
    const r = await sendViaBridge('no-such-bot', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /连接未建立/);
  });

  it('client 已失效(alive=false) → ok:false', async () => {
    pool.add('bot-dead', { alive: false, sendMessage: async () => ({ errcode: 0 }) });
    const r = await sendViaBridge('bot-dead', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /失效|未建立/);
  });

  it('sendMessage 抛异常 → ok:false', async () => {
    pool.add('bot-raw-2', {
      alive: true,
      sendMessage: async () => { throw new Error('boom'); },
    });
    const r = await sendViaBridge('bot-raw-2', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /推送异常/);
  });

  it('errcode 非 0 → ok:false（带 errcode）', async () => {
    pool.add('bot-raw-3', fakeClient(pool.sent, 9300));
    const r = await sendViaBridge('bot-raw-3', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /9300/);
  });

  it('缺 botId/target/content → ok:false（不依赖桥）', async () => {
    const r = await sendViaBridge('', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  it('kind=image：走 uploadMedia + sendMediaMessage 发图 → ok:true', async () => {
    const uploaded = [];
    pool.add('bot-img', {
      alive: true,
      uploadMedia: async (buf, opts) => {
        uploaded.push({ buf, opts });
        return { media_id: 'MEDIA-1' };
      },
      sendMediaMessage: async (target, type, mediaId) => {
        pool.sent.push({ target, media: { type, mediaId } });
        return { errcode: 0 };
      },
    });
    const r = await sendViaBridge('bot-img', 'WangMingLe', '', {
      kind: 'image',
      imageBase64: Buffer.from('PNGDATA').toString('base64'),
    });
    assert.equal(r.ok, true);
    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0].opts.type, 'image');
    assert.equal(uploaded[0].opts.filename, 'qrcode.png', 'filename 必填应透传默认值');
    assert.equal(uploaded[0].buf.toString(), 'PNGDATA');
    assert.equal(pool.sent[0].target, 'WangMingLe');
    assert.deepEqual(pool.sent[0].media, { type: 'image', mediaId: 'MEDIA-1' });
  });

  it('kind=image：uploadMedia 未返回 media_id → ok:false', async () => {
    pool.add('bot-img2', {
      alive: true,
      uploadMedia: async () => ({ errcode: 40001, errmsg: 'bad' }),
      sendMediaMessage: async () => ({ errcode: 0 }),
    });
    const r = await sendViaBridge('bot-img2', 'u', '', { kind: 'image', imageBase64: 'AAAA' });
    assert.equal(r.ok, false);
    assert.match(r.error, /上传临时素材失败/);
  });

  it('kind=image：sendMediaMessage errcode 非 0 → ok:false', async () => {
    pool.add('bot-img3', {
      alive: true,
      uploadMedia: async () => ({ media_id: 'M' }),
      sendMediaMessage: async () => ({ errcode: 9300, errmsg: 'no' }),
    });
    const r = await sendViaBridge('bot-img3', 'u', '', { kind: 'image', imageBase64: 'AAAA' });
    assert.equal(r.ok, false);
    assert.match(r.error, /9300/);
  });

  it('kind=image 但缺 imageBase64 → ok:false（不依赖桥）', async () => {
    const r = await sendViaBridge('b', 'c', '', { kind: 'image' });
    assert.equal(r.ok, false);
    assert.match(r.error, /imageBase64/);
  });

  it('图片超过 2MB → ok:false（服务端拦）', async () => {
    pool.add('bot-big', {
      alive: true,
      uploadMedia: async () => ({ media_id: 'M' }),
      sendMediaMessage: async () => ({ errcode: 0 }),
    });
    const big = Buffer.alloc(2 * 1024 * 1024 + 16, 1).toString('base64');
    const res = await fetch(`http://127.0.0.1:${boot.server.address().port}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot-big', target: 'u', kind: 'image', imageBase64: big }),
    });
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.match(data.error, /2MB/);
  });

  it('配置 token 后：token 不匹配 → HTTP 401', async () => {
    const s2 = await startBridge({ pool, port: 0, token: 't-secret' });
    try {
      const res = await fetch(`http://127.0.0.1:${s2.address().port}/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wrong', botId: 'b', target: 'c', content: 'x' }),
      });
      assert.equal(res.status, 401);
    } finally {
      await new Promise((r) => s2.close(r));
    }
  });

  it('配置 token 后：token 匹配 → 正常转发', async () => {
    pool.add('bot-tok', fakeClient(pool.sent));
    const s2 = await startBridge({ pool, port: 0, token: 't-secret' });
    try {
      const res = await fetch(`http://127.0.0.1:${s2.address().port}/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 't-secret', botId: 'bot-tok', target: 'c', content: 'x' }),
      });
      const data = await res.json();
      assert.equal(data.ok, true);
    } finally {
      await new Promise((r) => s2.close(r));
    }
  });

  it('非 /push 路径 → 404', async () => {
    const res = await fetch(`http://127.0.0.1:${boot.server.address().port}/nope`, { method: 'POST' });
    assert.equal(res.status, 404);
  });

  it('非法 JSON body → 400', async () => {
    const res = await fetch(`http://127.0.0.1:${boot.server.address().port}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    });
    assert.equal(res.status, 400);
  });
});

describe('buildAlertCardPayload（保留原有语义）', () => {
  const BINDING = { chatid: 'CHAT-1', status: 'active', botId: 'bot-1' };
  const ALERT = { content: '🔴【价格告警】变动 / 最低价 ¥434' };

  it('构造 markdown 主动推送 payload：chatid + chat_type=2(群)', () => {
    const p = buildAlertCardPayload(BINDING, ALERT);
    assert.equal(p.chatid, 'CHAT-1');
    assert.equal(p.chat_type, 2);
    assert.equal(p.msgtype, 'markdown');
    assert.match(p.markdown.content, /价格告警/);
  });

  it('markdown 内容带上告警正文', () => {
    const p = buildAlertCardPayload(BINDING, ALERT);
    assert.match(p.markdown.content, /¥434/);
  });
});

describe('出站函数（经桥）', () => {
  let boot; let pool;

  beforeEach(async () => {
    pool = makeFakePool();
    boot = await bootWithBridge(pool);
  });
  afterEach(async () => {
    await new Promise((r) => boot.server.close(r));
    boot.restore();
  });

  it('sendAibotMarkdown：群目标（botId + chatid）', async () => {
    pool.add('bot-a', fakeClient(pool.sent));
    const r = await sendAibotMarkdown({ botId: 'bot-a', chatid: 'chat-1' }, { content: 'hi' });
    assert.equal(r.ok, true);
    assert.equal(pool.sent[0].target, 'chat-1');
    assert.deepEqual(pool.sent[0].body.markdown, { content: 'hi' });
  });

  it('sendAibotMarkdown：缺 chatid → ok:false', async () => {
    const r = await sendAibotMarkdown({ botId: 'bot-a' }, { content: 'hi' });
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  it('sendAibotUserMsg：单聊目标（botId + userid）', async () => {
    pool.add('bot-b', fakeClient(pool.sent));
    const r = await sendAibotUserMsg({ botId: 'bot-b', userid: 'zhangsan' }, { content: 'dm' });
    assert.equal(r.ok, true);
    assert.equal(pool.sent[0].target, 'zhangsan');
    assert.deepEqual(pool.sent[0].body.markdown, { content: 'dm' });
  });

  it('sendAibotUserMsg：缺 userid → ok:false', async () => {
    const r = await sendAibotUserMsg({ botId: 'bot-b' }, { content: 'dm' });
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  it('sendAibotUserImageMsg：单聊发图（botId + userid）', async () => {
    const uploaded = [];
    pool.add('bot-d', {
      alive: true,
      uploadMedia: async (buf, opts) => {
        uploaded.push({ buf, opts });
        return { media_id: 'M2' };
      },
      sendMediaMessage: async (target, type, mediaId) => {
        pool.sent.push({ target, media: { type, mediaId } });
        return { errcode: 0 };
      },
    });
    const r = await sendAibotUserImageMsg(
      { botId: 'bot-d', userid: 'WangMingLe' },
      { imageBase64: Buffer.from('QR').toString('base64') },
    );
    assert.equal(r.ok, true);
    assert.equal(uploaded[0].buf.toString(), 'QR');
    assert.equal(uploaded[0].opts.filename, 'qrcode.png');
    assert.equal(pool.sent[0].target, 'WangMingLe');
    assert.deepEqual(pool.sent[0].media, { type: 'image', mediaId: 'M2' });
  });

  it('sendAibotUserImageMsg：带 caption → 图后再补一条 markdown', async () => {
    pool.add('bot-e', {
      alive: true,
      uploadMedia: async () => ({ media_id: 'M3' }),
      sendMediaMessage: async (target, type, mediaId) => {
        pool.sent.push({ target, media: { type, mediaId } });
        return { errcode: 0 };
      },
      sendMessage: async (target, body) => {
        pool.sent.push({ target, body });
        return { errcode: 0 };
      },
    });
    const r = await sendAibotUserImageMsg(
      { botId: 'bot-e', userid: 'u1' },
      { imageBase64: 'AAAA', caption: '扫码登录' },
    );
    assert.equal(r.ok, true);
    assert.equal(pool.sent.length, 2);
    assert.deepEqual(pool.sent[1].body.markdown, { content: '扫码登录' });
  });

  it('sendAibotUserImageMsg：缺 userid → ok:false', async () => {
    const r = await sendAibotUserImageMsg({ botId: 'b' }, { imageBase64: 'AAAA' });
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  it('sendAibotUserImageMsg：缺 imageBase64 → ok:false', async () => {
    const r = await sendAibotUserImageMsg({ botId: 'b', userid: 'u' }, {});
    assert.equal(r.ok, false);
    assert.match(r.error, /imageBase64/);
  });

  it('sendAibotAlertCard：active 绑定 → 走桥发送 chatid', async () => {
    pool.add('bot-c', fakeClient(pool.sent));
    const r = await sendAibotAlertCard(
      { status: 'active', chatid: 'chat-9', botId: 'bot-c' },
      { content: 'card-content' },
    );
    assert.equal(r.ok, true);
    assert.equal(pool.sent[0].target, 'chat-9');
    assert.deepEqual(pool.sent[0].body.markdown, { content: 'card-content' });
  });

  it('sendAibotAlertCard：非 active 绑定 → ok:false（不发桥）', async () => {
    const r = await sendAibotAlertCard(
      { status: 'pending', chatid: 'chat-9', botId: 'bot-c' },
      { content: 'x' },
    );
    assert.equal(r.ok, false);
    assert.match(r.error, /未激活/);
    assert.equal(pool.sent.length, 0);
  });

  it('sendAibotAlertCard：无 chatid → ok:false（不发桥）', async () => {
    const r = await sendAibotAlertCard({ status: 'active', chatid: '', botId: 'bot-c' }, { content: 'x' });
    assert.equal(r.ok, false);
    assert.match(r.error, /未激活/);
    assert.equal(pool.sent.length, 0);
  });

  it('桥不可达（端口无人监听）→ ok:false 且不抛异常', async () => {
    const keep = process.env.AIBOT_BRIDGE_PORT;
    process.env.AIBOT_BRIDGE_PORT = '1'; // 极不可能有人监听
    try {
      const r = await sendAibotMarkdown({ botId: 'b', chatid: 'c' }, { content: 'x' });
      assert.equal(r.ok, false);
      assert.match(r.error, /bridge/);
    } finally {
      process.env.AIBOT_BRIDGE_PORT = keep;
    }
  });
});
