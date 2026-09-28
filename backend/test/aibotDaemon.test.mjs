import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import mongoose from 'mongoose';

// 守护进程接线契约:帧 → 路由 → 回复指令 → WSClient 调用;绑定激活 → 连接池接入。
// 全假连接,不真连企微。
import { createDaemon } from '../src/aibot/daemon.mjs';
import { AibotConnectionPool, createFakeWsClientForTest } from '../src/aibot/connectionPool.mjs';
import AibotBinding from '../src/models/AibotBinding.mjs';

const MONGODB_TEST_URI = process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27018/hotelradar_test';

function makeFakeClientFactory() {
  const clients = [];
  return {
    clients,
    factory(opts) {
      const c = createFakeWsClientForTest(opts);
      c.replyStreamCalls = [];
      c.replyCalls = [];
      c.reply = async (frame, body) => { c.replyCalls.push({ frame, body }); return { errcode: 0 }; };
      c.replyStream = async (frame, streamId, content, finish) => { c.replyStreamCalls.push({ frame, streamId, content, finish }); return { errcode: 0 }; };
      c.sentMessages = [];
      c.sendMessage = async (chatid, body) => { c.sentMessages.push({ chatid, body }); return { errcode: 0, errmsg: 'ok' }; };
      clients.push(c);
      return c;
    },
  };
}

// 等待异步帧处理完成:轮询断言条件成立,避免全量并发时固定 sleep 不足导致 flaky
async function waitFor(pred, { timeoutMs = 3000, intervalMs = 25, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      if (await pred()) return;
    } catch (err) { lastErr = err; }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  if (lastErr) throw lastErr;
  throw new Error(`waitFor 超时(${timeoutMs}ms): ${what}`);
}

describe('aibot daemon 接线契约', () => {
  let pool;
  let fx;
  let daemon;

  beforeEach(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await AibotBinding.deleteMany({});
    fx = makeFakeClientFactory();
    pool = new AibotConnectionPool({ clientFactory: fx.factory });
    daemon = createDaemon({ pool });
    await daemon.start();
  });

  afterEach(async () => {
    await daemon?.stop();
    await AibotBinding.deleteMany({});
    await mongoose.disconnect();
  });

  it('start 时为所有 active 绑定建立连接', async () => {
    await AibotBinding.create({
      userId: new mongoose.Types.ObjectId(),
      hotelId: 'WYN-DAEMON-1',
      botId: 'bot-live',
      botSecret: 's',
      chatid: 'CHAT-LIVE',
      status: 'active',
    });
    await daemon.syncBindings();
    assert.equal(pool.has('bot-live'), true);
  });

  it('收到群消息帧 → 路由 → replyStream 回复(markdown)', async () => {
    await AibotBinding.create({
      userId: new mongoose.Types.ObjectId(),
      hotelId: 'WYN-DAEMON-2',
      botId: 'bot-2',
      botSecret: 's',
      chatid: 'CHAT-2',
      status: 'active',
    });
    await daemon.syncBindings();
    const client = pool.get('bot-2');
    client.emitFrame('message.text', {
      body: {
        chatid: 'CHAT-2',
        chattype: 'group',
        from: { userid: 'u1' },
        msgtype: 'text',
        text: { content: '@HotelRadar 帮助' },
      },
      headers: { req_id: 'r1' },
    });
    // 事件处理是异步的:轮询至回复出现(全量并发下固定 sleep 不稳)
    await waitFor(() => client.replyStreamCalls.length >= 1, { what: '帮助指令回复' });
    const call = client.replyStreamCalls[0];
    assert.match(call.content, /指令/);
    assert.equal(call.finish, true);
  });

  it('绑定指令:口令校验通过 → 激活 + 该 bot 接入连接池 + 回复确认', async () => {
    const { hashBindingCode } = await import('../src/aibot/bindingCode.mjs');
    await AibotBinding.create({
      userId: new mongoose.Types.ObjectId(),
      hotelId: 'WYN-DAEMON-3',
      hotelName: '汉庭·守护进程测试店',
      botId: 'bot-3',
      botSecret: 's',
      status: 'pending',
      chatid: '',
      bindingCodeHash: hashBindingCode('HR-AB12CD'),
      bindingCodeExpireAt: new Date(Date.now() + 15 * 60_000),
    });
    // pending 绑定的 bot 还没连接——守护进程收到指令时按需接入
    const client = (await pool.ensure({ botId: 'bot-3', secret: 's' }), pool.get('bot-3'));
    client.emitFrame('message.text', {
      body: {
        chatid: 'CHAT-NEW',
        chattype: 'group',
        from: { userid: 'u1' },
        msgtype: 'text',
        text: { content: '@HotelRadar 绑定 HR-AB12CD' },
      },
      headers: { req_id: 'r2' },
    });
    await waitFor(async () => {
      const b = await AibotBinding.findOne({ botId: 'bot-3' }).select('+bindingCodeHash');
      return b?.status === 'active';
    }, { what: '绑定激活落库' });
    // 激活落库
    const b = await AibotBinding.findOne({ botId: 'bot-3' }).select('+bindingCodeHash');
    assert.equal(b.status, 'active');
    assert.equal(b.chatid, 'CHAT-NEW');
    assert.equal(b.bindingCodeHash, '', '激活后口令必须单次消费清空');
    // 回复确认
    await waitFor(() => client.replyStreamCalls.length >= 1, { what: '绑定确认回复' });
    assert.match(client.replyStreamCalls[0].content, /汉庭·守护进程测试店/);
  });

  it('价格指令:查 ScrapeRecord 返回真实价格', async () => {
    const ScrapeRecord = (await import('../src/models/ScrapeRecord.mjs')).default;
    await AibotBinding.create({
      userId: new mongoose.Types.ObjectId(),
      hotelId: 'WYN-DAEMON-4',
      botId: 'bot-4',
      botSecret: 's',
      chatid: 'CHAT-4',
      status: 'active',
    });
    await ScrapeRecord.create({
      userId: new mongoose.Types.ObjectId(),
      hotelId: 'WYN-DAEMON-4',
      providerId: 'jj',
      providerHotelId: 'DAEMON4',
      hotelName: '汉庭·价格测试店',
      date: new Date().toISOString().slice(0, 10),
      minPrice: 399,
      rooms: [{ name: '大床房', minPrice: 399, stock: 5 }],
      raw: { provider: 'jj', note: '主采记录' }, // 主形态判定需 nearby/futurePrices/raw 任一非空,否则被当竞对补采记录过滤
      scrapedAt: new Date(),
    });
    await daemon.syncBindings();
    const client = pool.get('bot-4');
    client.emitFrame('message.text', {
      body: {
        chatid: 'CHAT-4',
        chattype: 'group',
        from: { userid: 'u1' },
        msgtype: 'text',
        text: { content: '@HotelRadar 价格' },
      },
      headers: { req_id: 'r3' },
    });
    await waitFor(() => client.replyStreamCalls.length >= 1, { what: '价格指令回复' });
    assert.match(client.replyStreamCalls[0].content, /汉庭·价格测试店/);
    assert.match(client.replyStreamCalls[0].content, /399/);
    await ScrapeRecord.deleteMany({ hotelId: 'WYN-DAEMON-4' });
  });
});
