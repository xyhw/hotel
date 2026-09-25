# v2.0 采集架构重构 —— 实施计划

spec：docs/superpowers/specs/2026-09-25-v2-scrape-arch-redesign.md
执行方式：主会话直接执行（前两轮子代理超时），TDD 红绿 + 分层提交

## Task 1：测试先行（RED）
`backend/test/v2ScrapeArch.test.mjs`：
- buildRoomsStats 归一化契约（rooms/统计口径）
- 派生逻辑：competitorHotels 非空即派生（读 spawnCompetitorJob 相关源码断言：无 snapshotNearbyHasPrice 短路）
- 补采落库 upsert：mock scraper + mongo-mock 或直接读源码契约 + 集成断言（按现有 test 范式，参照 competitorLimit.test.mjs）
- future7d times 解析契约（"08:00,16:00" → 时刻列表；hour/minute 兼容并入）
提交：`test: lock v2 scrape architecture contracts`

## Task 2：buildRoomsStats 抽取（GREEN-1）
scrapeService.mjs 抽公共函数，主采 persistSuccessfulScrape 与竞对落库共用同一口径。
提交：`refactor: extract buildRoomsStats shared normalization`

## Task 3：竞对落库 + 取消短路（GREEN-2）
- collectCompetitorPrices 补采循环落库（D2 upsert）；缓存命中路径同样落库（D3 缓存含 rooms）
- spawnCompetitorJob 删短路（D1）；失败隔离（D4）已有 catch 保持
提交：`feat: persist competitor rooms as first-class scrape records`

## Task 4：future7d 双时刻（GREEN-3）
scheduler.mjs getFuture7dConfig 支持 `future7d.times`；runFuture7dScrapeOnce 按"日期+时刻"去重；scheduleHelper DEFAULTS 兜底 "08:00,16:00"。
提交：`feat: schedule future7d twice daily via times config`

## Task 5：版本 2.0.0
三端 package.json + /health。
提交：`chore: bump version to 2.0.0`

## Task 6：运行时验证
- backend 全量 npm test
- PM2 完整路径重启 backend，验证新 PID/online/health（应显示 2.0.0）
- 对已配竞对的活跃监控手动触发一轮：mongosh 验证竞对 ScrapeRecord 出现且 rooms 非空、同日 upsert 生效（再触发一次不重复）
- curl compare 接口：competitorRooms 非空、下钻 roomCompare 有对标行
- E2E：playwright 下钻页截图（房型列表 + 逐房型对标可见）
- frontend-h5 / admin 测试与 build 无需改（零前端改动），但跑一遍回归
- backend/public 不变（前端无改动）
- 工作区干净，city-codes 不混入

## 验收清单
- [ ] 竞对 ScrapeRecord 含 rooms，M2 下钻页有房型数据
- [ ] 同日重复触发不膨胀记录数（upsert）
- [ ] 华住系主采后竞对 job 必派生
- [ ] future7d 一天两个时刻各跑一次
- [ ] /health 显示 2.0.0
