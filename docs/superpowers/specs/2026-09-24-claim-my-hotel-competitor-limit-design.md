# P1+P2 语义统一与竞争圈上限套餐化设计

日期：2026-09-24
状态：已获用户批准
前置讨论：产品语义梳理（用户=酒店店长/收益负责人；一人一店为常态，多店=高级功能；竞争圈默认 3 家，上限按套餐后台可调）

## P1 语义统一与文案（“添加监控酒店” → “认领我的酒店”）

### 背景

系统真实使用逻辑：用户先**认领自家酒店**（“我的酒店”），再配置竞争圈（竞对酒店）。当前全文案叫“添加监控酒店”，语义模糊，无法区分“我的酒店”与“被监控的任意酒店”。

数据结构不需要动：`MonitorList`（每用户 1~N 条）即“我的酒店”，内嵌 `competitorHotels[]` 即“竞争圈”。

### 改动清单

仅改文案与文档，不改接口路径、不改数据模型：

| 范围 | 改动 |
|---|---|
| H5 `Home.vue` | 引导卡片“添加监控酒店”→“认领我的酒店”；按钮文案同步 |
| H5 `MonitorList.vue` / `Search.vue` / `Profile.vue` 等页面出现的“添加监控/监控酒店”字样 | 面向用户语境统一为“我的酒店”/“认领酒店”；列表标题“我的监控”→“我的酒店” |
| H5 `Competitors.vue` | “管理竞争圈酒店”保留；“默认竞争圈”保留 |
| Admin `Monitors.vue` / `Users.vue` 等 | 管理后台展示文案同步为“我的酒店（监控项）”风格，保持后台理解成本 |
| 后端报文文案（错误提示等） | “监控酒店不存在”→“我的酒店不存在”；`opLog('monitor.add')` 的 label 改为“认领酒店”，**opLog 的 action 代码值不变**（避免日志体系破坏） |
| `docs/API_GUIDE.md` | 接口描述同步，注明“MonitorList = 我的酒店（认领）”语义 |
| `README.md` / `docs/RUNBOOK.md` 若有相关表述 | 同步 |

约束：
- API 路径（`/api/hotels/monitor` 等）、集合名、字段名**全部不动**
- `opLog` action 代码（`monitor.add`）不动，仅改 label 展示
- “竞争圈酒店”术语保留，与“竞对酒店”混用统一为“竞争圈酒店”

### 验收

1. H5 全端不再出现“添加监控酒店”字样（测试断言）
2. Admin 后台语义一致
3. 后端测试全绿（改动的报文文案若被测试断言，同步更新断言）

## P2 竞争圈上限套餐化（competitorLimit）

### 背景

竞对上限 3 家硬编码在 4 处 `slice(0, 3)`。产品要求：上限按套餐区分，后台可改，免费版默认 3。

### 套餐字段

`DEFAULT_PLAN_DEFINITIONS` 四套餐各加 `competitorLimit: 3`：

- free: 3（默认）
- pro / enterprise / api: 3 起步，Admin 后台可调

存量兼容：`SystemConfig` 已保存的 `admin.planDefinitions` 为旧结构，读取时缺字段自动落默认 3，无数据迁移。后台 PATCH 一次后即持久化新字段。

### 后端改动

1. `entitlements.mjs`
   - `DEFAULT_PLAN_DEFINITIONS` 加 `competitorLimit: 3`
   - `mergePlanDefinition` 透传：`Number.isFinite` 且 ≥1 时取整，否则默认 3
   - `getUserEntitlements` 响应携带 `competitorLimit`
2. `nearbyContext.mjs`
   - `normalizeCompetitorRows(rows, limit = 3)`：加第二参数，`slice(0, limit)`
   - `normalizeCompetitorResponseState`（内部调用处）同步传参；`buildNearbyContext` 等调用方按调用点就近传入
3. `scrapeService.mjs`
   - `collectCompetitorPrices`：按用户套餐 limit 截断 `selectedCompetitors`（通过 `getUserEntitlements(user)`，已有缓存基建）
   - 快照 nearby 写入处 `slice(0, 3)` → `slice(0, limit)`（默认 3）
4. `routes/hotels.mjs`
   - GET `/monitor/:hotelId/competitors` 响应加 `competitorLimit` 字段
   - PUT `/monitor/:hotelId/competitors`：数量校验 `normalized.length > competitorLimit` → 400 `竞争圈酒店数量超出当前套餐上限（N）`
   - GET 自动填充默认竞对处 `normalizeCompetitorRows(nearbyCandidates)` 传 limit
5. `routes/admin/access.mjs`
   - PATCH `/plans/:code` 增加 `competitorLimit` 处理（整数、≥1 校验）

### Admin 前端

- `Plans.vue` 套餐表新增「竞争圈上限」列：`el-input-number v-model="row.competitorLimit" :min="1"`，保存走现有 PATCH 流程

### H5 前端

- `Competitors.vue`：
  - “已选 x/3”分母改读接口返回的 `competitorLimit`
  - 超限提示：“当前套餐竞争圈上限 N 家，升级套餐可扩展”（复用现有权限提示样式）

### 明确不做（YAGNI）

- 跨集团竞对支持（后端仍保留同集团校验；涉及采集池按供应商拆分，另行立项 P2b）
- 历史数据清洗（108 条无竞对配置的监控继续自动填充默认 3 家）
- 双酒店用户数据调整（按用户指示不动）
- 按监控项粒度差异化上限

### 测试

- 新增 `backend/test/competitorLimit.test.mjs`：
  - `mergePlanDefinition` 透传/缺省 3/非法值回退
  - `normalizeCompetitorRows(rows, 5)` 截 5 行；缺省截 3
  - `DEFAULT_PLAN_DEFINITIONS` 全套餐含 `competitorLimit`
- 现有断言若涉及 GET competitors 响应结构，补 `competitorLimit` 断言
- 回归 137 个后端测试 + H5/admin 前端测试全绿

### 验收

1. Admin 后台把某套餐 `competitorLimit` 调为 5 → 该套餐用户 H5 可配置 5 家竞对，采集任务按 5 家执行
2. free 用户配置第 4 家 → 400/前端提示升级
3. 不动后台时行为与现状完全一致（默认 3）
4. Admin Plans 页可编辑该字段并持久化

## 实施顺序

1. P1 文案（一个 commit）
2. P2 后端字段+校验（一个 commit）
3. P2 Admin + H5 前端（一个 commit）
4. 测试 + 回归 + 生产重启验证
