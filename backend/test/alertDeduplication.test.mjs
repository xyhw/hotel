// backend/test/alertDeduplication.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import dayjs from 'dayjs';
import Alert from '../src/models/Alert.mjs';
import { recordOrAggregateAlert, archiveExpiredAlerts } from '../src/services/alertService.mjs';

const MONGO_URI = process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27018/hotelradar_test';

test.before(async () => {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(MONGO_URI);
  }
});

test.after(async () => {
  await mongoose.disconnect();
});

test('Alert model accepts occurrenceCount and timestamp fields', () => {
  const alert = new Alert({
    userId: new mongoose.Types.ObjectId(),
    hotelId: 'TEST_H1',
    type: 'stock_low',
    title: '测试预警',
    occurrenceCount: 5,
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
    status: 'pending',
  });
  assert.equal(alert.occurrenceCount, 5);
  assert.ok(alert.firstSeenAt);
  assert.ok(alert.lastSeenAt);
});

test('recordOrAggregateAlert increments occurrenceCount when same rule fires in same day', async () => {
  const userId = new mongoose.Types.ObjectId();
  const hotelId = 'TEST_H2';
  const ruleId = new mongoose.Types.ObjectId();

  await Alert.deleteMany({ userId, hotelId });

  // 第一次触发：创建新告警
  const res1 = await recordOrAggregateAlert({
    userId,
    hotelId,
    hotelName: '测试酒店',
    type: 'stock_low',
    ruleId,
    ruleName: '库存紧张',
    title: '测试酒店 · 库存紧张',
    detail: '第一次触发',
    severity: 'medium',
  });
  assert.equal(res1.isNew, true);
  assert.equal(res1.alert.occurrenceCount, 1);

  // 第二次触发（同日）：累加计数，不新建
  const res2 = await recordOrAggregateAlert({
    userId,
    hotelId,
    hotelName: '测试酒店',
    type: 'stock_low',
    ruleId,
    ruleName: '库存紧张',
    title: '测试酒店 · 库存紧张',
    detail: '第二次触发',
    severity: 'medium',
  });
  assert.equal(res2.isNew, false);
  assert.equal(res2.alert._id.toString(), res1.alert._id.toString());
  assert.equal(res2.alert.occurrenceCount, 2);
  assert.equal(res2.alert.detail, '第二次触发');

  // 清理
  await Alert.deleteMany({ userId, hotelId });
});

test('archiveExpiredAlerts updates pending alerts older than 7 days to expired', async () => {
  const userId = new mongoose.Types.ObjectId();
  const hotelId = 'TEST_H3';

  await Alert.deleteMany({ userId, hotelId });

  // 创建一个 8 天前的 pending 告警
  const eightDaysAgo = dayjs().subtract(8, 'day').toDate();
  await Alert.create({
    userId,
    hotelId,
    type: 'stock_low',
    title: '过期告警',
    status: 'pending',
    sentAt: eightDaysAgo,
    createdAt: eightDaysAgo,
  });

  // 创建一个今天的 pending 告警
  await Alert.create({
    userId,
    hotelId,
    type: 'stock_low',
    title: '新鲜告警',
    status: 'pending',
    sentAt: new Date(),
  });

  const archivedCount = await archiveExpiredAlerts({ days: 7, userId });
  assert.equal(archivedCount, 1, '应恰好归档 1 条超 7 天的告警');

  const remainingPending = await Alert.countDocuments({ userId, hotelId, status: 'pending' });
  assert.equal(remainingPending, 1, '今天的告警应依然保持 pending');

  const expiredCount = await Alert.countDocuments({ userId, hotelId, status: 'expired' });
  assert.equal(expiredCount, 1, '老告警应流转为 expired');

  // 清理
  await Alert.deleteMany({ userId, hotelId });
});
