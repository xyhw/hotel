# 测试数据污染治理 实施计划

日期：2026-09-26
spec：docs/superpowers/specs/2026-09-26-test-data-pollution-cleanup-design.md
测试基座：backend/test/testDataIsolation.test.mjs（新建）

## Task 1 — 生产清理脚本

- [ ] 写 `ops/scripts/purge-test-data.mjs`（mongoose 连 MONGODB_URI；识别 openid /^test-openid-/、username /^case_/、hotelId /^(TEST-HOTEL-|huazhu:HZTEST-)/；级联 14 集合；--dry-run/--apply 双模式）
- [ ] `node ops/scripts/purge-test-data.mjs`（dry-run）→ 输出清单给用户确认
- [ ] `--apply` 执行 → 复核各集合删除计数
- [ ] 实机验证：HZTEST 监控为 0；admin Dashboard 用户数回落真实值；华住采集成功率恢复（等下一轮调度观察）
- [ ] commit `feat: add test data purge script and clean production`

## Task 2 — api-smoke 隔离（RED→GREEN）

- [ ] RED：testDataIsolation.test.mjs 断言 api-smoke 源码含 hotelradar_test + dropDatabase + 不含生产 URI
- [ ] GREEN：改 api-smoke（URI 默认值、before dropDatabase、after dropDatabase+disconnect、plan 测试补清理）
- [ ] 验证：node --test test/api-smoke.test.mjs 全绿 + dry-run 复查生产库不再新增 test-openid
- [ ] commit `fix: isolate api smoke tests from production database`

## Task 3 — 调度护栏 + 空房型放大器（RED→GREEN）

- [ ] RED：断言 scheduler.mjs/scrapeQueue.mjs 含 TEST_HOTEL_ID_PATTERN 跳过；scraper.mjs 对 kind==='empty' 不进通道冷却
- [ ] GREEN：scheduler 入队前跳过 + queue consume 侧跳过（双保险）；_markChannelFailure 对 EMPTY_ROOM_LIST 提前 return（不计数不冷却）
- [ ] 验证：npm test 全绿；手动 grep 确认 monitor_add 路径也不漏（triggerScrape→enqueue 侧跳过）
- [ ] commit `fix: skip test hotel ids in scheduler and stop empty room cooldown`

## 验收清单
- [ ] backend npm test 全绿（203+3 新增）
- [ ] 生产库 test-openid 用户=0、TEST-HOTEL/HZTEST 监控=0
- [ ] api-smoke 连 hotelradar_test，跑后生产库零新增
- [ ] 下一轮调度后华住成功率显著回升（观察 Dashboard 健康列）
