# v2 M5+M6：Admin 完成度收尾 + 旧页面清扫 设计文档

日期：2026-09-26
状态：已批准（M5 原语义按现状重估后合并 M6）

## 一、背景

原 v2 重构 spec（2026-09-25-v2-reposition-design.md）定义：
- M5 Admin 重构：Dashboard 经营概览 + Hotels 店维度聚合
- M6 收尾：旧页面删除、语义清扫、文档更新

实地调研发现 M5 两个目标**已存在**：
- `/api/admin/dashboard`（428 行聚合）+ Dashboard.vue（424 行）：用户/订单/积分/采集健康/集团拆分/AI 建议健康/最近监控
- Hotels.vue（195 行）+ `/admin/monitors`：店维度聚合、搜索/城市/状态筛选、订阅抽屉、共享刷新

因此 M5 重估为「完成度缺口修补」，与 M6 合并为一个冲刺。

## 二、调研发现的问题（按优先级）

### P0-1 `/admin/monitors` 聚合被竞对形态记录污染（真实 bug）
`backend/src/routes/admin/monitors.mjs` 的 `/monitors` 与 `/monitors/:hotelId/detail`：
- `/monitors`：`ScrapeRecord.aggregate` 按 `scrapedAt desc` `$group $first` 取最新记录 → 双身份酒店（既是某用户主店、又是另一家店竞对）会把**竞对补采形态记录**（nearby 空、价格可能是同轮竞对采集价）当作「最新价格/售罄率」展示
- `/monitors/:hotelId/detail`：`records[0]` 同样裸取最新一条 → `latestPrice/latestSoldOutRate` 同源污染

与 M4 修过的用户侧读侧 bug 完全同源（见 `isMainFormRecord` 语义：主形态 = nearby 非空 OR futurePrices 非空 OR 带 raw；空数组不算）。

**修法**：不能在 Node 侧过滤（聚合在 Mongo 侧 `$first` 已定型），必须在聚合 `$match` 阶段加主形态条件：
```js
{ $match: { hotelId: { $in: ids }, $or: [
  { nearby: { $exists: true, $ne: [] } },
  { futurePrices: { $exists: true, $ne: [] } },
  { raw: { $exists: true } },
]}}
```
detail 接口同理（find 加同一 $or；注意 detail 的 records 列表本身是给管理员看原始序列的，保留全部记录，仅 `latestRecord` 选取时过滤主形态）。

### P0-2 Dashboard 集团拆分表未渲染后端已给的 health 字段
`/api/admin/dashboard` 的 providerSummary[].health 已含 `jobsToday/successCount/failedCount/orphanedCount/successRate/avgDurationMs/topErrors`，Dashboard.vue 集团拆分表只渲染 6 列（集团/酒店数/订阅/活跃/今日采集/最近采集），health 数据前端没吃 → 管理员看不到采集成功率与失败原因。

**修法**：集团拆分表加「采集健康」列（成功率徽标 + failed/orphaned 计数 + hover/展开 topErrors）。延续现有 `.table` 范式，不引入新组件库依赖。

### P1-1 H5 死页面清扫（M6）
- `frontend-h5/src/pages/Reports.vue`（66 行）：路由 `/reports` 挂载但**无任何入口**（grep 全 src 无跳转），旧报告页遗留
- `frontend-h5/src/pages/More.vue`（27 行）：**无路由引用**的孤儿组件（底部菜单五项化后被遗弃）

**修法**：删除两个文件；`/reports` 路由改重定向 `/hotel`（防外链/书签 404）；`Reports` 的 import 一并清除。Reports 页依赖的 `services/reports.ts` 如无他处引用也一并删除。

### P1-2 admin 统一门槛契约锁定（M5 完成度）
现状：`admin.mjs:28 router.use(authenticate, requireAdmin)` 已统一保护全部 admin 接口（含子路由挂载）。`adminCapabilityCatalog` 的 `admin.dashboard.view` 等是导航/描述元数据，非权限中间件——设计即如此（admin 一视同仁），**不新增**中间件，只补契约测试锁住该统一门槛（防止未来拆路由时丢失）。

### P2-1 文档收尾（M6）
- `docs/RUNBOOK.md`：补 M4 后的操作事实（compare premium 字段、双身份容错语义、溢价门槛、admin PATCH 双开关）
- `docs/API_GUIDE.md`：补 `/api/monitor/compare/:hotelId` 响应的 premium 字段（weekendPremium/gapTrends/stockCompare + 门控行为）、`/api/ai-advice/:hotelId`、`/decision/ai/:hotelId` 前端路由

## 三、任务拆分（TDD，每任务一 commit）

- **Task 1**：admin monitors 聚合主形态过滤（P0-1）→ 契约测试 + 实机验证（用测试号 WYN4514502 双身份场景对比修复前后 latestPrice）
- **Task 2**：Dashboard 集团拆分表渲染 health（P0-2）→ 前端契约测试 + 实机截图验证数据
- **Task 3**：H5 死页清扫（P1-1）→ 删文件 + 路由重定向 + 引用检查
- **Task 4**：admin 统一门槛契约测试（P1-2）
- **Task 5**：文档收尾（P2-1）+ 三端回归（backend npm test / H5 test+build / admin test+build）+ PM2 重启 + backend/public 同步

## 四、明确不做

- 不做 Dashboard/Hotels 视觉重构（结构已达标，无需求驱动）
- 不接 `admin.dashboard.view` 到权限中间件（设计是统一门槛，catalog 仅元数据）
- 不动 Reports 后端接口（`/api/monitor/report/*` 若存在则保留，仅删 H5 死页；管理员侧无引用即无影响）
- 不引入前端新依赖
- 同程渠道接入不在本里程碑（需先立专项调研）
