# v2 M5+M6：Admin 完成度收尾 + 旧页面清扫 实施计划

日期：2026-09-26
spec：docs/superpowers/specs/2026-09-26-v2-m5-m6-admin-cleanup-design.md
测试基座：backend/test/v2M5M6AdminCleanup.test.mjs（新建，node --test 源码契约风格，延续 M3/M4 范式）

## Task 1 — admin monitors 聚合主形态过滤（P0 bug）

RED（先写测试，全部失败）：
- 新建 backend/test/v2M5M6AdminCleanup.test.mjs：
  - `admin monitors aggregation filters main-form records`：断言 monitors.mjs 源码含主形态 $or 条件（`nearby`/`futurePrices` 非空或 `raw` 存在）于 ScrapeRecord 聚合 $match 中；且 `$ne: []` 出现（空数组不算主形态）
  - `admin monitor detail latest record picks main-form`：断言 detail 接口 latestRecord 选取用 isMainFormRecord（或等价 $or 查询）

GREEN：
- monitors.mjs `/monitors`：latestRecords 聚合的 `$match: { hotelId: { $in: hotelIds } }` 后追加主形态 $or 条件（同字段在 $match 内合并）
- monitors.mjs `/monitors/:hotelId/detail`：records 查询保留全量（管理员看原始序列），但 `latestRecord` 改为 `records.find(isMainFormRecord) || records[0]`（复用 compareService.isMainFormRecord，import 引入）

验证：
- `cd backend && node --test test/v2M5M6AdminCleanup.test.mjs` 全绿
- `npm test` 192+ 全绿
- 实机：PATCH admin token → GET /api/admin/monitors?q=WYN4514502 → 确认 lastPrice 与主采口径一致（对比 mongosh 手查 22:01 主采记录 minPrice）
- commit: `fix: filter main-form records in admin monitor aggregation`

## Task 2 — Dashboard 集团拆分渲染 health（P0 完成度）

RED：
- 同测试文件追加：`dashboard renders provider health column`：断言 admin Dashboard.vue 含 `successRate`、`topErrors`（或 `failedCount`）渲染

GREEN：
- admin/src/views/Dashboard.vue 集团拆分表加「采集健康」列：`{{ row.health?.successRate }}%` 成功率徽标（<80% danger、80-95% warning、≥95% success）+ `{{ row.health?.failedCount }}` 失败 + `{{ row.health?.orphanedCount }}` 僵尸 + topErrors tooltip（el-tooltip 或 title 属性，延续现有依赖）
- 集团拆分表若无 health（旧缓存），显示 `-` 不报错

验证：
- admin `npm test` + `npm run build`
- 实机 GET /api/admin/dashboard → providerSummary[].health 有值 → 前端渲染（curl 断言字段存在即可，视觉由用户验收）
- commit: `feat: render scrape health in admin dashboard provider table`

## Task 3 — H5 死页清扫（M6）

RED：
- 追加：`h5 dead pages removed`：断言 frontend-h5/src/router/index.ts 不含 `name: 'Reports'`、`/reports` 为重定向；断言 src/pages/Reports.vue 与 src/pages/More.vue 不存在（用 existsSync）

GREEN：
- 删 frontend-h5/src/pages/Reports.vue、More.vue、services/reports.ts
- router：`{ path: '/reports', name: 'Reports', component: Reports }` → `{ path: '/reports', redirect: '/hotel' }`；删 Reports import
- grep 确认无残留引用（More.vue 本就无路由，直接删文件）

验证：
- frontend-h5 `npm test` + `npm run build`
- curl http://127.0.0.1:3000/（backend 静态）确认构建产物正常；`/reports` 路由重定向（vite build 后静态托管由后端 SPA fallback 处理）
- commit: `chore: remove dead h5 reports and more pages`

## Task 4 — admin 统一门槛契约测试（M5 完成度）

RED+GREEN 一体（测试锁定现状，无需改产品码）：
- 追加：`admin routes guarded by unified requireAdmin`：断言 backend/src/routes/admin.mjs 含 `router.use(authenticate, requireAdmin)` 且在子路由挂载（createAdminXxxRouter / use）之前（index 顺序断言：use 行号 < dashboard 行号）
- 运行确认直接绿（锁定现状）；若红则说明门槛被破坏，需修复

验证：npm test 全绿
- commit: `test: lock admin unified auth guard contract`

## Task 5 — 文档收尾 + 全量回归（M6）

- docs/RUNBOOK.md 追加「v2 M4/M5 事实」小节：compare premium 字段与门控、溢价严格门槛（8/16）与「数据积累中」、双身份容错（isMainFormRecord 三消费点）、admin PATCH plans 双开关、Redis 降级行为
- docs/API_GUIDE.md 追加：`GET /api/monitor/compare/:hotelId` 响应字段（weekendPremium/gapTrends/stockCompare + free 剥离行为）、`GET /api/monitor/compare/:hotelId/competitor/:competitorHotelId` 的 gapTrend/weekendPremium 字段、前端路由 `/decision/ai/:hotelId`
- 全量回归：backend npm test（192+5）、H5 npm test+build、admin npm test+build
- backend/public 同步 H5 构建产物 + commit
- PM2 重启三端 + health 检查
- commit: `docs: record v2 m4 m5 operational facts`

## 验收清单

- [ ] node --test test/v2M5M6AdminCleanup.test.mjs 全绿（约 6 测试）
- [ ] backend npm test 全绿（198）
- [ ] H5/admin test+build 全绿
- [ ] /api/admin/monitors?q=WYN4514502 lastPrice = 主采口径价
- [ ] /reports 重定向 /hotel；Reports.vue/More.vue/reports.ts 不存在
- [ ] Dashboard 集团拆分含健康列（curl 有 health 字段）
- [ ] PM2 三端 online + health ok
- [ ] 工作区干净（除 city-codes.json/.pi/tc_capture.mjs）
