import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import express from 'express';
import http from 'node:http';
import jwt from 'jsonwebtoken';

// 测试隔离约定:连独立测试库,绝不连生产库。
// 本文件会 dropDatabase,因此必须用**专属库名**(hotelradar_test_aibot),
// 否则会误删并发运行的其他测试文件的数据与索引。
const MONGODB_TEST_URI = process.env.MONGO_TEST_URI_AIBOT || 'mongodb://127.0.0.1:27018/hotelradar_test_aibot';

import aibotRoutes from '../src/routes/aibot.mjs';
import authRoutes from '../src/routes/auth.mjs';
import User from '../src/models/User.mjs';
import AibotBot from '../src/models/AibotBot.mjs';
import AibotBinding from '../src/models/AibotBinding.mjs';
import MonitorList from '../src/models/MonitorList.mjs';
import { hashBindingCode } from '../src/aibot/bindingCode.mjs';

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

let seq = 0;
async function createTestUser(extra = {}) {
  seq += 1;
  return User.create({
    username: `abuser-${Date.now()}-${seq}`,
    nickname: '机器人路由测试',
    passwordHash: 'x',
    ...extra,
  });
}

async function addHotel(user, hotelId, name) {
  return MonitorList.create({ userId: user._id, hotelId, name });
}

const SECRET = 'SECRET-SHOULD-NEVER-LEAK-123456';

describe('智能机器人与群绑定 API /api/aibot', () => {
  before(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await mongoose.connection.db.dropDatabase();
    // 唯一索引断言依赖索引已建(否则重复插入不会报错)
    await AibotBot.syncIndexes();
    await AibotBinding.syncIndexes();
    const app = express();
    app.use(express.json());
    app.use('/api/aibot', aibotRoutes);
    app.use('/api/auth', authRoutes);
    server = http.createServer(app).listen(0);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server?.close();
    await mongoose.connection.db?.dropDatabase?.();
    await mongoose.disconnect();
  });

  it('未登录访问返回 401', async () => {
    const res = await api('GET', '/api/aibot/bots');
    assert.equal(res.status, 401);
  });

  it('添加机器人:成功入库,响应脱敏不吐 Secret', async () => {
    const u = await createTestUser();
    const res = await api('POST', '/api/aibot/bots', {
      token: tokenFor(u),
      body: { botId: 'aab1cdefghijklmnop03c', botSecret: SECRET, shareLink: 'https://work.weixin.qq.com/robot/xxx' },
    });
    assert.equal(res.status, 201);
    assert.ok(!JSON.stringify(res.body).includes(SECRET), '响应不得包含 Secret');
    assert.equal(res.body.bot.status, 'active');
    assert.equal(res.body.bot.shareLink, 'https://work.weixin.qq.com/robot/xxx');
    const dbBot = await AibotBot.findOne({ userId: u._id }).select('+botSecret');
    assert.equal(dbBot.botSecret, SECRET, 'Secret 必须入库(用于守护进程建连)');
  });

  it('缺少 BotID / Secret 返回 400', async () => {
    const u = await createTestUser();
    const r1 = await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botSecret: SECRET } });
    assert.equal(r1.status, 400);
    const r2 = await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-only' } });
    assert.equal(r2.status, 400);
  });

  it('同账号重复添加同一机器人返回 409', async () => {
    const u = await createTestUser();
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-dup-x', botSecret: SECRET } });
    const res = await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-dup-x', botSecret: SECRET } });
    assert.equal(res.status, 409);
  });

  it('GET /bindings:返回「我的酒店 × 绑定状态」合并列表', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-A1', '汉庭·甲店');
    await addHotel(u, 'HOTEL-A2', '汉庭·乙店');
    const res = await api('GET', '/api/aibot/bindings', { token: tokenFor(u) });
    assert.equal(res.status, 200);
    assert.equal(res.body.hotels.length, 2);
    assert.deepEqual(res.body.hotels.map((h) => h.hotelName), ['汉庭·甲店', '汉庭·乙店']);
    assert.equal(res.body.hotels[0].binding, null);
    assert.equal(res.body.bots.length, 0);
  });

  it('创建绑定:没有机器人时提示先添加机器人(400)', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-NOBOT', '无机器人店');
    const res = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-NOBOT' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /智能机器人/);
  });

  it('创建绑定:成功返回一次性口令 + pending 状态 + 引导话术', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-B1', '汉庭·绑定店');
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-bind-1', botSecret: SECRET } });
    const res = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-B1' } });
    assert.equal(res.status, 201);
    assert.match(res.body.code, /^HR-[A-Z0-9]{6}$/);
    assert.match(res.body.guide, /绑定 HR-/);
    assert.equal(res.body.binding.status, 'pending');
    assert.equal(res.body.binding.hotelName, '汉庭·绑定店');
    assert.equal(res.body.binding.codeAlive, true);
    // 口令只以哈希入库,明文不外泄
    const dbB = await AibotBinding.findOne({ hotelId: 'HOTEL-B1' }).select('+bindingCodeHash');
    assert.ok(dbB.bindingCodeHash);
    assert.notEqual(dbB.bindingCodeHash, res.body.code);
    assert.equal(dbB.bindingCodeHash, hashBindingCode(res.body.code));
    // 列表接口不再回显明文口令
    const list = await api('GET', '/api/aibot/bindings', { token: tokenFor(u) });
    assert.ok(!JSON.stringify(list.body).includes(res.body.code), '列表不得回显口令明文');
  });

  it('创建绑定:酒店不在我的监控列表 → 400', async () => {
    const u = await createTestUser();
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-b2', botSecret: SECRET } });
    const res = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'NOT-MINE' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /监控列表/);
  });

  it('一店一绑定:同店重复创建 → 409', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-B3', '汉庭·重复店');
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-b3', botSecret: SECRET } });
    await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-B3' } });
    const res = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-B3' } });
    assert.equal(res.status, 409);
  });

  it('重新生成口令:旧口令失效、新口令可用(仅 pending)', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-C1', '汉庭·换口令店');
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-c1', botSecret: SECRET } });
    const created = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-C1' } });
    const oldCode = created.body.code;
    const regen = await api('POST', `/api/aibot/bindings/${created.body.binding.id}/code`, { token: tokenFor(u) });
    assert.equal(regen.status, 200);
    assert.match(regen.body.code, /^HR-[A-Z0-9]{6}$/);
    assert.notEqual(regen.body.code, oldCode, '必须换新口令');
    const dbB = await AibotBinding.findOne({ hotelId: 'HOTEL-C1' }).select('+bindingCodeHash');
    assert.equal(dbB.bindingCodeHash, hashBindingCode(regen.body.code));
    assert.notEqual(dbB.bindingCodeHash, hashBindingCode(oldCode), '旧口令必须失效');
  });

  it('群已激活(active)时不允许重新生成口令 → 400', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-C2', '汉庭·已激活店');
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-c2', botSecret: SECRET } });
    const created = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-C2' } });
    await AibotBinding.updateOne(
      { _id: created.body.binding.id },
      { $set: { status: 'active', chatid: 'CHAT-C2', activatedAt: new Date() } },
    );
    const res = await api('POST', `/api/aibot/bindings/${created.body.binding.id}/code`, { token: tokenFor(u) });
    assert.equal(res.status, 400);
  });

  it('解绑:删除绑定记录', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-D1', '汉庭·解绑店');
    await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-d1', botSecret: SECRET } });
    const created = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-D1' } });
    const res = await api('DELETE', `/api/aibot/bindings/${created.body.binding.id}`, { token: tokenFor(u) });
    assert.equal(res.status, 200);
    assert.equal(await AibotBinding.countDocuments({ hotelId: 'HOTEL-D1' }), 0);
  });

  it('删除机器人:仍被绑定使用时 409;解绑后可以删', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-D2', '汉庭·删机器人店');
    const botRes = await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-d2', botSecret: SECRET } });
    const created = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-D2' } });
    const blocked = await api('DELETE', `/api/aibot/bots/${botRes.body.bot.id}`, { token: tokenFor(u) });
    assert.equal(blocked.status, 409);
    await api('DELETE', `/api/aibot/bindings/${created.body.binding.id}`, { token: tokenFor(u) });
    const ok = await api('DELETE', `/api/aibot/bots/${botRes.body.bot.id}`, { token: tokenFor(u) });
    assert.equal(ok.status, 200);
  });

  it('跨账号隔离:看不到也动不了别人的机器人与绑定', async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    await addHotel(a, 'HOTEL-ISO-A', 'A 的店');
    const botA = await api('POST', '/api/aibot/bots', { token: tokenFor(a), body: { botId: 'bot-iso-a', botSecret: SECRET } });
    const bindA = await api('POST', '/api/aibot/bindings', { token: tokenFor(a), body: { hotelId: 'HOTEL-ISO-A' } });

    // B 的列表里没有 A 的任何东西
    const listB = await api('GET', '/api/aibot/bindings', { token: tokenFor(b) });
    assert.equal(listB.status, 200);
    assert.equal(listB.body.hotels.length, 0);
    assert.equal(listB.body.bots.length, 0);

    // B 不能删 A 的绑定/机器人
    assert.equal((await api('DELETE', `/api/aibot/bindings/${bindA.body.binding.id}`, { token: tokenFor(b) })).status, 404);
    assert.equal((await api('DELETE', `/api/aibot/bots/${botA.body.bot.id}`, { token: tokenFor(b) })).status, 404);
    assert.equal(
      (await api('POST', `/api/aibot/bindings/${bindA.body.binding.id}/code`, { token: tokenFor(b) })).status,
      404,
    );
  });

  it('通知方式切到 aibot:需先有机器人 + 至少一个已激活群', async () => {
    const u = await createTestUser();
    await addHotel(u, 'HOTEL-N1', '汉庭·通知店');

    // 没有机器人 → 400
    const noBot = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u), body: { pushChannel: 'aibot' },
    });
    assert.equal(noBot.status, 400);
    assert.match(noBot.body.error, /智能机器人/);

    // 有机器人但无已激活群 → 400
    const botRes = await api('POST', '/api/aibot/bots', { token: tokenFor(u), body: { botId: 'bot-n1', botSecret: SECRET } });
    const created = await api('POST', '/api/aibot/bindings', { token: tokenFor(u), body: { hotelId: 'HOTEL-N1' } });
    const noActive = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u), body: { pushChannel: 'aibot' },
    });
    assert.equal(noActive.status, 400);
    assert.match(noActive.body.error, /激活/);

    // 激活群后可切换
    await AibotBinding.updateOne(
      { _id: created.body.binding.id },
      { $set: { status: 'active', chatid: 'CHAT-N1', activatedAt: new Date() } },
    );
    const ok = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u), body: { pushChannel: 'aibot' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.pushChannel, 'aibot');
    assert.ok(ok.body.aibotBotCount >= 1);
    assert.ok(ok.body.aibotActiveCount >= 1);
    assert.ok(!JSON.stringify(ok.body).includes(SECRET), '通知配置响应不得泄露 Secret');
    assert.ok(botRes.body.bot.id);

    // GET 也报可用性(前端据此渲染)
    const got = await api('GET', '/api/auth/me/notification-config', { token: tokenFor(u) });
    assert.equal(got.body.pushChannel, 'aibot');
    assert.equal(got.body.aibotBotCount, 1);
    assert.equal(got.body.aibotActiveCount, 1);
  });

  it('机器人不存在的 pushChannel 值被拒绝', async () => {
    const u = await createTestUser();
    const res = await api('PATCH', '/api/auth/me/notification-config', {
      token: tokenFor(u), body: { pushChannel: 'telegram' },
    });
    assert.equal(res.status, 400);
  });
});