import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import express from 'express';
import http from 'node:http';

// 测试隔离约定(华住事故后):连独立测试库 hotelradar_test,绝不连生产库
const MONGODB_TEST_URI = process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27018/hotelradar_test';

// 直接 import 真路由与中间件,不起完整 app(依赖面小、启动快)
import authRoutes from '../src/routes/auth.mjs';
import User from '../src/models/User.mjs';
import jwt from 'jsonwebtoken';
import { resetWecomBotRateStateForTest, setWecomBotFetchForTest } from '../src/services/wecomBotService.mjs';

let server;
let baseUrl;

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}

function tokenFor(u) {
  return jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET || 'dev_secret');
}

async function createTestUser(extra = {}) {
  const u = await User.create({
    username: `wbuser-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    nickname: '路由测试用户',
    passwordHash: 'x',
    ...extra,
  });
  return u;
}

describe('通知配置 API /api/auth/me/notification-config', () => {
  before(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    server = http.createServer(app).listen(0);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server?.close();
    await mongoose.connection.db?.dropDatabase?.();
    await mongoose.disconnect();
  });

  beforeEach(() => resetWecomBotRateStateForTest());
  after(() => setWecomBotFetchForTest(null));

  it('未登录访问返回 401', async () => {
    const res = await api('GET', '/api/auth/me/notification-config');
    assert.equal(res.status, 401);
  });

  it('GET 返回脱敏视图,不泄露原始 key', async () => {
    const u = await createTestUser({
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
      pushChannel: 'wecom_bot',
      wecomMentionMobile: '13800001111',
    });
    const res = await api('GET', '/api/auth/me/notification-config', { token: tokenFor(u) });
    assert.equal(res.status, 200);
    assert.equal(res.body.pushChannel, 'wecom_bot');
    assert.equal(res.body.wecomBotKeyBound, true);
    assert.equal(res.body.wecomBotKeyMasked, '693a****6666');
    assert.equal(res.body.wecomMentionMobile, '13800001111');
    // 关键:任何字段都不得包含完整 key
    assert.ok(!JSON.stringify(res.body).includes('693a91f6-1111-2222-3333-444455556666'));
  });

  it('GET 未绑定用户返回默认空视图', async () => {
    const u = await createTestUser();
    const res = await api('GET', '/api/auth/me/notification-config', { token: tokenFor(u) });
    assert.equal(res.status, 200);
    assert.equal(res.body.pushChannel, null);
    assert.equal(res.body.wecomBotKeyBound, false);
    assert.equal(res.body.wecomBotKeyMasked, '');
    assert.equal(res.body.wecomMentionMobile, '');
  });

  it('PATCH 支持完整 webhook URL 形态并归一化为纯 key', async () => {
    const u = await createTestUser();
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { wecomBotKey: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=693a91f6-1111-2222-3333-444455556666' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.wecomBotKeyMasked, '693a****6666');
    assert.equal(res.body.wecomBotKeyBound, true);
    const dbu = await User.findById(u._id);
    assert.equal(dbu.wecomBotKey, '693a91f6-1111-2222-3333-444455556666');
    assert.ok(dbu.wecomBotKeyUpdatedAt instanceof Date);
    assert.equal(dbu.pushChannel, 'wecom_bot', '从未选通道时保存 key 必须自动开启推送');
    assert.equal(res.body.pushChannel, 'wecom_bot');
  });

  it('PATCH 保存 key 不覆盖已显式选择的通道', async () => {
    const u = await createTestUser({ pushChannel: 'aibot' });
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { wecomBotKey: '693a91f6-1111-2222-3333-444455556666' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.pushChannel, 'aibot', '已选 aibot 不得被用户级 key 改成 wecom_bot');
  });

  it('PATCH key 非法格式返回 400', async () => {
    const u = await createTestUser();
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { wecomBotKey: 'not-a-uuid' },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /格式/);
  });

  it('PATCH 空串 key 代表解绑:清空 key 并把通道回落为 null', async () => {
    const u = await createTestUser({
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
      pushChannel: 'wecom_bot',
    });
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { wecomBotKey: '' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.wecomBotKeyBound, false);
    assert.equal(res.body.pushChannel, null);
    const dbu = await User.findById(u._id);
    assert.equal(dbu.wecomBotKey, '');
    assert.equal(dbu.pushChannel, null);
  });

  it('PATCH 设置 pushChannel=wecom_bot 但未绑定 key 返回 400', async () => {
    const u = await createTestUser();
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { pushChannel: 'wecom_bot' },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /key 未配置|先绑定/);
  });

  it('PATCH 设置 pushChannel=wecom_bot 且已绑 key 成功', async () => {
    const u = await createTestUser({ wecomBotKey: '693a91f6-1111-2222-3333-444455556666' });
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { pushChannel: 'wecom_bot' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.pushChannel, 'wecom_bot');
  });

  it('PATCH pushChannel 非法值返回 400', async () => {
    const u = await createTestUser();
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { pushChannel: 'sms' },
    });
    assert.equal(res.status, 400);
  });

  it('PATCH pushChannel=null 清回默认通道', async () => {
    const u = await createTestUser({
      wecomBotKey: '693a91f6-1111-2222-3333-444455556666',
      pushChannel: 'wecom_bot',
    });
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { pushChannel: null },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.pushChannel, null);
  });

  it('PATCH wecomMentionMobile 逗号分隔多手机号,过滤非法项与超量', async () => {
    const u = await createTestUser({ wecomBotKey: '693a91f6-1111-2222-3333-444455556666' });
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u),
      body: { wecomMentionMobile: '13800001111, abc, 13900002222，13800003333,13800004444,13800005555' },
    });
    assert.equal(res.status, 200);
    // 4 个合法手机号被截到前 3 个
    assert.equal(res.body.wecomMentionMobile, '13800001111,13900002222,13800003333');
  });

  it('POST /me/wecom-bot/test 未绑定 key 返回 400', async () => {
    const u = await createTestUser();
    const res = await api('POST', '/api/auth/me/wecom-bot/test', { token: tokenFor(u) });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /未配置|未绑定/);
  });

  it('POST /me/wecom-bot/test 已绑 key 时调用企微真发送并返回结果', async () => {
    let sentPayload = null;
    setWecomBotFetchForTest(async (url, init) => {
      sentPayload = { url, body: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) };
    });
    const u = await createTestUser({ wecomBotKey: '693a91f6-1111-2222-3333-444455556666' });
    const res = await api('POST', '/api/auth/me/wecom-bot/test', { token: tokenFor(u) });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.match(res.body.message, /请到群里查看/);
    // 发送确实发生且 key 正确携带
    assert.match(sentPayload.url, /key=693a91f6-1111-2222-3333-444455556666$/);
    assert.match(sentPayload.body.text.content, /绑定成功/);
  });

  it('POST /me/wecom-bot/test 发送失败时透传 errorType', async () => {
    setWecomBotFetchForTest(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 9499, errmsg: 'invalid webhook url' }) }));
    const u = await createTestUser({ wecomBotKey: '693a91f6-1111-2222-3333-444455556666' });
    const res = await api('POST', '/api/auth/me/wecom-bot/test', { token: tokenFor(u) });
    assert.equal(res.status, 502);
    assert.equal(res.body.errorType, 'invalid_key');
  });

  it('PATCH /profile 不接受 wecomBotKey 字段(防绕过通知配置接口)', async () => {
    const u = await createTestUser();
    const res = await api('PATCH', '/api/auth/profile', {
      token: tokenFor(u),
      body: { wecomBotKey: '693a91f6-1111-2222-3333-444455556666', nickname: '改名' },
    });
    assert.equal(res.status, 200);
    const dbu = await User.findById(u._id);
    assert.equal(dbu.wecomBotKey, ''); // nickname 可改,key 未被带进来
    assert.equal(dbu.nickname, '改名');
  });
});
