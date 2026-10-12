// ops/scripts/purge-test-data.mjs
// backend/purge-test-data.mjs —— 一次性生产数据清理（放 backend/ 下复用其 node_modules；用后即删的历史脚本，不提交也行）
// 背景：test/api-smoke.test.mjs 曾默认连生产库跑 E2E，两个测试存在数据泄漏
//（plan 测试零清理 + delete 测试断言中断时后续不执行），
// 残留监控被生产 scheduler 调度，empty_room_list 三连触发华住通道冷却，
// 导致真实酒店采集被误伤（详见 docs/superpowers/specs/2026-09-26-test-data-pollution-cleanup-design.md）。
//
// 用法：
//   node backend/purge-test-data.mjs                # dry-run，只打印将删数量
//   node backend/purge-test-data.mjs --apply         # 实际执行删除
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/hotelradar';

// 只删测试数据，绝不碰真实用户：
// - test-openid：api-smoke dev-login 每次生成的唯一 openid
// - case_*：api-smoke plan 测试注册的用户名前缀
// - TEST-HOTEL- / huazhu:HZTEST-：api-smoke 添加的假酒店 ID
const TEST_OPENID_RE = /^test-openid-/;
const TEST_USERNAME_RE = /^case_/;
const TEST_HOTEL_ID_RE = /^(TEST-HOTEL-|huazhu:HZTEST-|hr-test-)/;

const { connection } = await mongoose.connect(MONGODB_URI);
const db = connection.db;
console.log(`已连接 ${MONGODB_URI.replace(/\/\/[^@]*@/, '//***@')}（模式：${APPLY ? 'APPLY 实删' : 'DRY-RUN 预览'}）`);

// 1) 圈定测试用户
const testUsers = await db.collection('users').find({
  $or: [{ openid: TEST_OPENID_RE }, { username: TEST_USERNAME_RE }],
}, { projection: { _id: 1, openid: 1, username: 1, nickname: 1 } }).toArray();
const userIds = testUsers.map((u) => u._id);
console.log(`\n[users] 匹配 ${testUsers.length} 个测试用户（test-openid/case_ 前缀）`);

// 2) 圈定测试酒店 ID（独立于用户维度，凡 hotelId 命中一律清）
const hotelIdFilter = { hotelId: TEST_HOTEL_ID_RE };

// 3) 按集合清理：user 维度（userId in）或 hotel 维度（hotelId 命中）
const plans = [
  { name: 'users', filter: { _id: { $in: userIds } } },
  { name: 'monitorlists', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'creditaccounts', filter: { userId: { $in: userIds } } },
  { name: 'creditledgers', filter: { userId: { $in: userIds } } },
  { name: 'creditorders', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'orders', filter: { userId: { $in: userIds } } },
  { name: 'alerts', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'scrapejobs', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'scraperecords', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'aiadvicefeedbacks', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'aiadvicepagecaches', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'rangeadvicecaches', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'rangeadvicelogs', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
  { name: 'operationlogs', filter: { $or: [{ userId: { $in: userIds } }, hotelIdFilter] } },
];
// 注意：不动 systemconfigs（通道冷却状态等基础设施配置）

let totalDeleted = 0;
console.log('\n各集合清理计划：');
for (const plan of plans) {
  const coll = db.collection(plan.name);
  let count;
  try {
    count = await coll.countDocuments(plan.filter);
  } catch {
    console.log(`  [${plan.name}] 集合不存在，跳过`);
    continue;
  }
  const sample = count > 0 ? await coll.find(plan.filter, { projection: { _id: 1, hotelId: 1, openid: 1, username: 1 } }).limit(3).toArray() : [];
  const sampleText = sample.map((s) => JSON.stringify({ _id: String(s._id).slice(-8), hotelId: s.hotelId, openid: s.openid, username: s.username })).join(' ');
  console.log(`  [${plan.name}] 将删 ${count} 条${sampleText ? '  样本: ' + sampleText : ''}`);
  if (APPLY && count > 0) {
    const r = await coll.deleteMany(plan.filter);
    totalDeleted += r.deletedCount;
    console.log(`    ✓ 已删除 ${r.deletedCount}`);
  }
}

// 4) 复核：清理后应归零的断言
if (APPLY) {
  const leftoverMonitors = await db.collection('monitorlists').countDocuments(hotelIdFilter);
  const leftoverUsers = await db.collection('users').countDocuments({ $or: [{ openid: TEST_OPENID_RE }, { username: TEST_USERNAME_RE }] });
  console.log(`\n✅ 清理完成：共删 ${totalDeleted} 条`);
  console.log(`复核：TEST/HZTEST 监控残留 ${leftoverMonitors}（应=0）| test 用户残留 ${leftoverUsers}（应=0）`);
  if (leftoverMonitors > 0 || leftoverUsers > 0) {
    console.error('❌ 仍有残留，请检查识别规则');
    process.exitCode = 1;
  }
} else {
  console.log('\n（dry-run 未执行删除；确认无误后加 --apply 执行）');
}

await mongoose.disconnect();
