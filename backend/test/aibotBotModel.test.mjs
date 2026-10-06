import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import AibotBot from '../src/models/AibotBot.mjs';

// 专属测试库:避免与共享库 hotelradar_test(其他文件会 dropDatabase)互相踩踏

describe('AibotBot 模型(集团级机器人凭证)', () => {
  it('schema 含核心字段:userId/botId/botSecret/label/shareLink/shared/status', () => {
    const paths = Object.keys(AibotBot.schema.paths);
    for (const f of ['userId', 'botId', 'botSecret', 'label', 'shareLink', 'shared', 'status', 'lastConnectedAt', 'lastError']) {
      assert.ok(paths.includes(f), `缺少字段 ${f}`);
    }
    assert.equal(AibotBot.schema.paths.shared.options.default, false, 'shared 默认 false');
    assert.equal(AibotBot.schema.paths.label.isRequired, true, 'label 必填:群告警互动提示依赖系统内机器人名');
  });

  it('status 枚举: active | invalid', () => {
    const enumVals = AibotBot.schema.paths.status.enumValues;
    assert.deepEqual(enumVals.sort(), ['active', 'invalid']);
  });

  it('唯一索引:botId 全局唯一(同一凭证全系统只登记一条,防双连接互踢)', () => {
    const idx = AibotBot.schema.indexes();
    const combo = idx.find((i) => JSON.stringify(i[0]) === '{"botId":1}' && i[1]?.unique === true);
    assert.ok(combo, 'botId 全局唯一索引缺失');
    const legacy = idx.find((i) => JSON.stringify(i[0]) === '{"userId":1,"botId":1}' && i[1]?.unique === true);
    assert.ok(!legacy, '旧的 userId+botId 组合唯一索引应已移除');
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
        label: '密文查询测试机',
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

  it('同 botId 重复登记被全局唯一索引拒绝(含跨账号场景)', async () => {
    const mongoose = (await import('mongoose')).default;
    const uri = process.env.MONGO_TEST_URI_AIBOT || 'mongodb://127.0.0.1:27018/hotelradar_test_aibot_bot';
    await mongoose.connect(uri);
    const userId = new mongoose.Types.ObjectId();
    const botId = `bot-dup-${Date.now()}`;
    try {
      // 唯一索引必须已建(并发跑全量时索引可能尚未构建,导致重复插入不报错)
      await AibotBot.syncIndexes();
      await AibotBot.create({ userId, botId, botSecret: 's1', label: '唯一索引测试机A' });
      await assert.rejects(
        () => AibotBot.create({ userId, botId, botSecret: 's2', label: '唯一索引测试机B' }),
        /duplicate key|E11000/,
        '同账号重复登记必须被拒绝',
      );
      // 跨账号同 botId 也必须拒绝:两账号同凭证会在 daemon 建两条长连接互踢
      await assert.rejects(
        () => AibotBot.create({ userId: new mongoose.Types.ObjectId(), botId, botSecret: 's3', label: '唯一索引测试机C' }),
        /duplicate key|E11000/,
        '跨账号同 botId 重复登记必须被拒绝',
      );
      // shared 标记可写入
      const sharedBot = await AibotBot.create({
        userId: new mongoose.Types.ObjectId(),
        botId: `bot-shared-${Date.now()}`,
        botSecret: 's4',
        label: '共享标记测试机',
        shared: true,
      });
      assert.equal(sharedBot.shared, true, 'shared 标记应可写入');
      await sharedBot.deleteOne();
    } finally {
      await AibotBot.deleteMany({ botId });
      await mongoose.disconnect();
    }
  });
});