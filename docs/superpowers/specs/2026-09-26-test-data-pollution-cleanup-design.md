# 测试数据污染治理（华住采集失败事故根因）设计文档

日期：2026-09-26
状态：已批准

## 一、事故复盘（证据链）

- **现象**：admin Dashboard 集团拆分显示华住采集成功率 42.6%（136 失败/日），锦江 100%
- **根因链**：
  1. `test/api-smoke.test.mjs` 默认连**生产库** `mongodb://127.0.0.1:27018/hotelradar`（spawn dev server + MONGODB_URI 继承）
  2. 两个测试泄漏监控数据：
     - `plan definition changes`：注册 case_* 用户 + 添加 `TEST-HOTEL-*-1/-2`，**无任何清理**（add3 被套餐上限 403 拒绝，-1/-2 留库）→ 91 条 TEST-HOTEL 残留
     - `hotels/monitor add...delete`：有 DELETE 清理，但断言失败时 node:test 中断整个文件，后续 test 不执行 → 09-25 三次运行中断，残留 3 条 `huazhu:HZTEST-*` 监控（openid 时间戳与 hotelId 时间戳一致的实证）
  3. HZTEST 假 ID 在华住 API 查无此店 → 每轮采集 `empty_room_list`
  4. `scraper.mjs _markChannelFailure`：`consecutiveFailures >= 3` 即通道冷却（不区分错误类型）→ hz_v2 冷却 20min 起指数翻倍上限 3h；hz_legacy 30min 起上限 4h
  5. 生产 scheduler 持续调度 3 条残留监控（近 24h 69 次）→ 冷却不断续期 → **通道冷却期内的 13 家真实华住酒店采集全部 CHANNEL_COOLDOWN 失败**（84 个 SCRAPE_FAILED 的真相）
- **量化污染**：114 个 test-openid 用户（占全库 186 的 61%）、114 个积分账户、91 条 TEST-HOTEL + 3 条 HZTEST 监控、97 条 HZTEST job；Dashboard 用户数/采集统计被虚高
- **佐证**：`test/syncIndexes.test.mjs` 早已用独立库 `hotelradar_test` + dropDatabase 的正确范式；api-smoke 是唯一漏网

## 二、修复设计（三层，TDD）

### Task 1 — 生产数据清理（一次性脚本 `ops/scripts/purge-test-data.mjs`）
- 连生产 Mongo（复用 `MONGODB_URI` env，默认 `mongodb://127.0.0.1:27018/hotelradar`）
- **识别规则**（只删测试数据，绝不碰真实用户）：
  - 用户：`openid: /^test-openid-/` 或 `username: /^case_/`
  - 监控/记录：`hotelId: /^(TEST-HOTEL-|huazhu:HZTEST-)/`
- **级联清理**（按 userId / hotelId）：users、monitorlists、creditaccounts、creditledgers、creditorders、orders、alerts、scrapejobs、scraperecords、aiadvicefeedbacks、aiadvicepagecaches、rangeadvicecaches、rangeadvicelogs、operationlogs
- **安全**：默认 `--dry-run` 打印每集合将删数量与抽样；`--apply` 才执行；执行后打印各集合删除计数；**不删 systemconfigs**（通道冷却状态等基础设施配置）
- 清理后华住冷却自然到期（已验证当前全部「已过期」），无需手动复位

### Task 2 — api-smoke 测试隔离（治根）
- MONGODB_URI 默认改 `mongodb://127.0.0.1:27018/hotelradar_test`（沿用 syncIndexes 范式）
- 文件头 before：连接测试库后 `dropDatabase()`（幂等，先清旧再跑）
- teardown：kill server 前 dropDatabase（本测试文件污染测试库无妨，但保持卫生）；即使断言中断，`after` 钩子由 node:test 保证执行
- 修正 `plan definition changes` 测试：结束前删除本测试创建的监控与用户（补 case_* 用户清理）
- 断言顺序不变（保持原有测试语义）

### Task 3 — 调度器护栏 + 空房型放大器修复
1. **scheduler 护栏**：`scheduler.mjs` 调度前跳过测试形态 hotelId（`/^TEST-HOTEL-/`、`/^huazhu:HZTEST-/`），常量 `TEST_HOTEL_ID_PATTERN` 一处定义；同时 scrapeQueue 入队时同样跳过（防 monitor_add 直触发）
2. **空房型不计通道冷却**：`scraper.mjs _markChannelFailure` 中 `EMPTY_ROOM_LIST`（kind: 'empty'）**不递增 consecutiveFailures、不触发冷却**——空房型是酒店维度问题（该店真没房/假 ID），不是通道问题；原逻辑把个别酒店的空房型放大成全通道冷却，是本次事故的放大器
3. HZTEST 假 ID 首采失败同理不再毒化通道

### 测试（新文件 `backend/test/testDataIsolation.test.mjs`）
- Task 2 契约：api-smoke 源码断言含 `hotelradar_test`、`dropDatabase`、无生产 URI 直连
- Task 3 契约：scheduler/queue 源码断言含 TEST_HOTEL_ID_PATTERN 跳过；scraper 断言 EMPTY_ROOM_LIST 不进通道冷却（`normalizeErrorMeta` 返回 kind 后 `_markChannelFailure` 对 kind==='empty' 提前 return）
- Task 1 为一次性脚本，dry-run 输出即为验收（不写自动化断言）

## 三、明确不做
- 不做测试数据全量回归审计（只处理已实证的两个泄漏测试）
- 不动 `_markChannelFailure` 其他错误类型的冷却策略（RATE_LIMIT/AUTH/BLOCKED 维持现状）
- 不批量修历史 user 表结构（清理后自然干净）
- 同程渠道接入不在本里程碑
