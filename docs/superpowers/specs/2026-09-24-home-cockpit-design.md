# P3 首页驾驶舱改版设计

日期：2026-09-24
状态：已获用户批准（三态驾驶舱方案）
前置：P1 语义统一已完成（“认领我的酒店”）、P2 竞争圈上限套餐化已完成

## 目标

把首页从“带搜索框的介绍页”重构为“我的酒店驾驶舱”：登录即回答“我的酒店现在怎么样、竞争圈在干什么、有什么要处理的”。

## 数据流（零后端改动，全部复用现有接口）

进入 Home 并行请求：

1. `getMonitorList('active')` → 我的酒店列表（三态判断 + 主卡）
2. `getAlerts({ limit: 3 })` → 最新预警（title/detail/severity/actionUrl 均现成）
3. `getMonitorStatus({ includeTrend: true })` → 每店 lastScrape/hasToday/sparkline（已认领时）
4. `getProfile()` → plan/hotelLimit（多店入口显隐）

竞对最新价取自最新 `ScrapeRecord.nearby`（已含 minPrice，实测数据结构确认）。

## 三态渲染

### 态一：未认领（list 为空）

- 引导卡：“认领你的酒店，开始监控” + [立即认领] → `/search`
- 保留原 hero 介绍卡作氛围背景

### 态二：单店驾驶舱（默认态）

1. **我的酒店主卡**：名称/集团·城市/今日均价/涨跌（sparkline 前后对比）/采集新鲜度/查看详情
2. **竞争圈卡**：最新记录 nearby 带价列表（3 家，套餐可扩）+ [调整竞争圈] → `/competitors`
3. **最新预警卡**：最近 3 条（severity 色点 + detail 首行 + 相对时间），点击进 actionUrl，[全部] → `/alerts`
4. **[+ 认领酒店]** 入口：仅 `hotelLimit > 1` 时显示

### 态三：多店（>1 家）

- 主卡顶部加酒店切换 chips，切换重拉该店数据；其余同态二

## 组件结构

| 组件 | 职责 |
|---|---|
| `Home.vue`（改） | 三态路由 + 并行加载 + 状态条 |
| `src/components/HotelCockpitCard.vue`（新） | 主卡：今日价/涨跌/新鲜度 |
| `src/components/CompetitorStrip.vue`（新） | 竞争圈带价列表 |
| `src/components/LatestAlertsCard.vue`（新） | 预警 3 条 + 空态 |

每个组件 <100 行、props 驱动、可独立测试。

## 关键细节

- **搜索框删除**：首页不再放搜索表单；`/search` 页已承载全部搜索逻辑（含集团/城市/关键词校验），未认领态与多店入口跳转过去即可
- **hero 介绍卡**：未认领态保留；已认领态删除
- **涨跌显示**：sparkline ≥2 点时 `↑/↓ + 百分比`；不足 2 点显示 `—`
- **采集新鲜度**：`hasToday` → “今日已采”；否则“上次采集 X 前”（相对时间）
- **免费用户**：不显示 [+ 认领酒店]（hotelLimit=1，避免点击即 403）
- **错误处理**：四路请求各自 catch 降级，预警失败显示空态卡，主数据失败显示重试；沿用现有 load 模式
- **微信登录保持下线**

## 不做（YAGNI）

- 不新增后端接口、不改 DB
- 不做价格折线图（sparkline 文字涨跌足够）
- 不做竞对涨跌对比（只展示当前价，趋势属详情页职责）

## 测试

新增 `frontend-h5/tests/homeCockpit.test.mjs`（源码断言）：

- 三态条件渲染结构存在（空态引导/单店/多店切换）
- 新组件文件存在且 props 约定匹配
- 首页无搜索框残留（“去搜索”不存在）
- 接口路径引用正确（monitor/status、alerts、profile）

回归：authMode.test.mjs 锁定微信下线不回潮。

## 验收标准

1. 未认领 → 引导卡 + [立即认领] 可达 `/search`
2. 单店 → 首屏一屏内可见主卡 + 竞争圈 + 最新预警
3. 预警可点进 actionUrl；[全部] 进 `/alerts`
4. 前端测试全绿 + vite build 通过 + dev server 手测三态
5. 双主题（editorial）样式适配
