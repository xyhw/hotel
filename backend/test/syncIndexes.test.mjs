// test/syncIndexes.test.mjs
// 验证启动时索引同步逻辑：能补齐 schema 声明但库内缺失的索引（写测试用独立测试库，不影响业务库）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const TEST_URI = process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27018/hotelradar_test';

let ScrapeJob;

before(async () => {
  await mongoose.connect(TEST_URI);
  await mongoose.connection.dropDatabase();
  ScrapeJob = (await import('../src/models/ScrapeJob.mjs')).default;
});

after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('syncMongoIndexes 补齐 schema 中缺失的唯一索引', async () => {
  // dropDatabase 后集合不存在，调用 syncMongoIndexes 应自动建集合并补齐唯一索引
  const { syncMongoIndexes } = await import('../src/config/syncIndexes.mjs');
  await syncMongoIndexes();
  // 现在再查初始化返回，应该有 _id_ + parentJobId_1_jobType_1 两个索引

  const afterIndexes = await ScrapeJob.collection.indexes();
  const names = afterIndexes.map(i => i.name);
  assert.ok(names.includes('parentJobId_1_jobType_1'), '应创建 future7d 去重唯一索引');

  const dedupIndex = afterIndexes.find(i => i.name === 'parentJobId_1_jobType_1');
  assert.equal(dedupIndex.unique, true, '索引应为唯一索引');
  assert.deepEqual(dedupIndex.partialFilterExpression, {
    jobType: 'future7d',
    status: { $in: ['queued', 'running', 'success'] },
  }, '索引应有 partial filter，只约束活跃 future7d');
});

async function makeJob(overrides = {}) {
  return ScrapeJob.create({
    userId: new mongoose.Types.ObjectId(),
    source: 'scheduler',
    hotelId: 'h-x',
    providerId: 'huazhu',
    ...overrides,
  });
}

test('数据库中重复 future7d job 会被唯一索引拒绝（E11000）', async () => {
  const parent = await makeJob({ jobType: 'main', status: 'success', hotelId: 'h1', providerId: 'huazhu' });
  await makeJob({
    jobType: 'future7d', status: 'queued', providerId: 'huazhu',
    parentJobId: parent._id,
  });
  await assert.rejects(
    makeJob({
      jobType: 'future7d', status: 'queued', providerId: 'huazhu',
      parentJobId: parent._id,
    }),
    (err) => err?.code === 11000,
    '同一父任务下重复的活跃 future7d job 应触发唯一索引冲突'
  );
});

test('非活跃 future7d job（failed）不冲突', async () => {
  const parent = await makeJob({ jobType: 'main', status: 'success', hotelId: 'h2', providerId: 'jinjiang' });
  await makeJob({
    jobType: 'future7d', status: 'failed', providerId: 'jinjiang', parentJobId: parent._id,
  });
  const ok = await makeJob({
    jobType: 'future7d', status: 'queued', providerId: 'jinjiang', parentJobId: parent._id,
  });
  assert.equal(ok.status, 'queued', 'failed 状态的 future7d 不应阻挡新 job');
});