// AibotIdentity 模型:人 ↔ 企微身份映射。唯一索引确保同一机器人下一个人的 active 身份唯一。
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AibotIdentity from '../src/models/AibotIdentity.mjs';

describe('AibotIdentity 模型', () => {
  before(async () => {
    // 专属测试库:避免与共享库 hotelradar_test(其他文件会 dropDatabase)互相踩踏
    const uri = process.env.MONGO_TEST_URI_AIBOT || 'mongodb://127.0.0.1:27018/hotelradar_test_aibot_identity';
    await mongoose.connect(uri);
    await AibotIdentity.syncIndexes();
  });
  after(async () => {
    await AibotIdentity.deleteMany({});
    await mongoose.disconnect();
  });

  it('创建 pending 身份，默认字段正确', async () => {
    const doc = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'zhangsan',
    });
    assert.equal(doc.status, 'pending');
    assert.equal(doc.identityCodeHash, '');
    assert.equal(doc.identityCodeExpireAt, null);
    assert.equal(doc.label, '');
  });

  it('同一机器人下同一 wecomUserid 的 active 身份不可重复(条件唯一索引)', async () => {
    const botRef = new mongoose.Types.ObjectId();
    await AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: 'dup', status: 'active' });
    await assert.rejects(
      () => AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: 'dup', status: 'active' }),
      (err) => err.code === 11000,
    );
  });

  it('不同机器人下同一 wecomUserid 的 active 身份可共存(跨机器人隔离)', async () => {
    // 两条都置 active,确保真的受唯一索引约束,以验证隔离维度是 botRef
    const a = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'shared-id',
      status: 'active',
    });
    const b = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'shared-id',
      status: 'active',
    });
    assert.notEqual(String(a._id), String(b._id));
  });

  it('多个 pending 身份(wecomUserid 为空串)可共存', async () => {
    const botRef = new mongoose.Types.ObjectId();
    const a = await AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: '' });
    const b = await AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: '' });
    assert.notEqual(String(a._id), String(b._id));
  });

  it('isActive 按 status 判定', async () => {
    const pending = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'p1',
    });
    const active = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'a1',
      status: 'active',
    });
    assert.equal(pending.isActive(), false);
    assert.equal(active.isActive(), true);
  });
});