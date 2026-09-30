import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import AibotBot from '../src/models/AibotBot.mjs';

// 专属测试库:避免与共享库 hotelradar_test(其他文件会 dropDatabase)互相踩踏

describe('AibotBot 模型(集团级机器人凭证)', () => {
  it('schema 含核心字段:userId/botId/botSecret/label/shareLink/status', () => {
    const paths = Object.keys(AibotBot.schema.paths);
    for (const f of ['userId', 'botId', 'botSecret', 'label', 'shareLink', 'status', 'lastConnectedAt', 'lastError']) {
      assert.ok(paths.includes(f), `缺少字段 ${f}`);
    }
  });

  it('status 枚举: active | invalid', () => {
    const enumVals = AibotBot.schema.paths.status.enumValues;
    assert.deepEqual(enumVals.sort(), ['active', 'invalid']);
  });

  it('唯一索引:userId+botId 组合唯一(同账号同机器人只登记一次)', () => {
    const idx = AibotBot.schema.indexes();
    const combo = idx.find((i) => JSON.stringify(i[0]) === '{"userId":1,"botId":1}' && i[1]?.unique === true);
    assert.ok(combo, 'userId+botId 组合唯一索引缺失');
  });

  it('botSecret 默认查询不吐密文;显式 select 可取', async () => {
    const mongoose = (await import('mongoose')).default;
    const uri = process.env.MONGO_TEST_URI_AIBOT || 'mongodb://127.0.0.1:27018/hotelradar_test_aibot_bot';
    await mongoose.connect(uri);
    try {
      const doc = await AibotBot.create({
        userId: new mongoose.Types.ObjectId(),
        botId: `bot-sec-${Date.now()}`,
        botSecret: 'SECRET-PLAIN-TEXT',
      });
      const found = await AibotBot.findOne({ _id: doc._id });
      assert.equal(found.botSecret, undefined, '默认查询不得返回 botSecret');
      const explicit = await AibotBot.findOne({ _id: doc._id }).select('+botSecret');
      assert.equal(explicit.botSecret, 'SECRET-PLAIN-TEXT');
      assert.equal(explicit.isUsable(), true, 'active 机器人可用');
      await doc.deleteOne();
    } finally {
      await mongoose.disconnect();
    }
  });

  it('同账号同 botId 重复登记被唯一索引拒绝', async () => {
    const mongoose = (await import('mongoose')).default;
    const uri = process.env.MONGO_TEST_URI_AIBOT || 'mongodb://127.0.0.1:27018/hotelradar_test_aibot_bot';
    await mongoose.connect(uri);
    const userId = new mongoose.Types.ObjectId();
    const botId = `bot-dup-${Date.now()}`;
    try {
      // 唯一索引必须已建(并发跑全量时索引可能尚未构建,导致重复插入不报错)
      await AibotBot.syncIndexes();
      await AibotBot.create({ userId, botId, botSecret: 's1' });
      await assert.rejects(
        () => AibotBot.create({ userId, botId, botSecret: 's2' }),
        /duplicate key|E11000/,
      );
      // 不同账号可用同一 botId(理论场景),不冲突
      await AibotBot.create({ userId: new mongoose.Types.ObjectId(), botId, botSecret: 's3' });
    } finally {
      await AibotBot.deleteMany({ botId });
      await mongoose.disconnect();
    }
  });
});