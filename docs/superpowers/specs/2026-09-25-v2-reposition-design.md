# HotelRadar v2.0 大改版设计：从监控工具到店长经营决策系统

日期：2026-09-25  
状态：已逐项确认（Q1=A 大改版，Q2=A 单店中心制，Q3=C 全维度对比，Q4=A 全局阈值预警，Q5=C 统计+AI 分层预测，Q6=B Admin 同步重构）  
前置：P1-P4 已完成（文案统一、竞争圈套餐化、首页三态驾驶舱、选择器+质量加固）

## 产品定位

使用者 = 酒店店长 / 收益负责人。核心价值链：**认领我的酒店 → 建竞争圈 → 采集数据 → 对比分析 + 预警 → 调价决策**。一人一店为常态（free hotelLimit=1），多店为高级功能。

## 一、H5 信息架构（Q2=A 单店中心制 + 新导航方案：竞争圈一级模块 + 预警/AI 合并决策中心）

### 底部菜单（新）

首页｜我的酒店｜竞争圈｜决策中心｜我的

导航心智：看现状（首页）→ 看我的店（我的酒店）→ 看对手（竞争圈）→ 做决策（决策中心）→ 我自己（我的）

### 页面地图

```
首页（驾驶舱，P3 已完成，微调）
  └→ 添加我的酒店 / 切换酒店

我的酒店（原 MonitorList + HotelDetail 合并升级，瘦身两 Tab）
  ├─ 顶部：酒店卡片（当前价、趋势、新鲜度）+ 多店切换器（复用 P4 组件）
  ├─ Tab1 概览：本店关键指标 + 竞争圈速览（复用 CompetitorStrip，点击入竞争圈模块）
  └─ Tab2 历史：价格/库存历史走势（现有 Analytics 内容迁入）
  单店用户直达；多店用户经选择器切换

竞争圈（M2 新建 CompetitorHub，一级页面）
  ├─ 圈内竞对列表：速览矩阵（价差/排名，每行可点下钻）
  ├─ 对比分析区：竞对动态流、库存对比、价差走势（原 CompareAnalytics 内容）
  ├─ 竞对下钻详情页（子路由，父级导航高亮=竞争圈）
  └─ 竞对管理入口（原 Competitors.vue 编辑器，页内入口）
  空态：引导页（"添加 2-3 家竞对，解锁价格对比分析"+ 大按钮直达添加流程）

决策中心（M3/M4 新建 DecisionHub）
  ├─ Tab1 预警（默认落地）：预警列表 + 对比预警卡片 + 预警设置入口
  ├─ Tab2 AI 建议：竞对动态解读（耗积分）+ 原有单店/7日建议
  └─ 未读红点挂模块级（底部导航上）

我的（Profile/More/Orders 等个人中心，不动）
```

### 删除/合并的页面

- `MonitorList.vue`：功能并入我的酒店概览 Tab，路由 `/monitors` 重定向 `/hotel`
- `HotelDetail.vue`：升级为我的酒店页本体，路由 `/hotel/:hotelId?`（单店免参数）
- `Analytics.vue` / `AnalyticsDetail.vue`：内容拆入我的酒店"历史" Tab 与竞争圈对比分析，旧路由重定向
- `Competitors.vue`：管理功能迁入竞争圈页入口，弹层编辑器保留；路由 `/competitors` 重定向 `/circle`
- `Alerts.vue`：成为决策中心 Tab1，路由 `/alerts` 重定向 `/decision`
- 原 AI 建议页：成为决策中心 Tab2

### 组件拆分

我的酒店页（HotelWorkspace）：
- `HotelHeaderCard.vue`：酒店名/集团/城市 + 当前最低价 + 趋势箭头 + 数据新鲜度
- `HistoryTrend.vue`：历史走势图表（原 Analytics 图表组件迁移复用）

竞争圈页（CompetitorHub）：
- `CompetitorMatrix.vue`：竞对列表/价格对比矩阵（价差/排名/近7次走势，行可点）
- `CompetitorEvents.vue`：竞对动态流时间线
- `StockCompare.vue`：库存/满房率对比（PRO 门控）
- `GapTrend.vue`：价差走势与周末推演（PRO 门控）
- `CompetitorDetail.vue`：竞对下钻详情页（路由 `/circle/competitor/:competitorHotelId`），见下
- 竞对管理复用现有 `Competitors.vue` 编辑器逻辑

决策中心（DecisionHub）：
- 预警 Tab 复用/演进现有 `Alerts.vue` 列表与新增对比预警卡片
- AI Tab 复用现有 advice 页结构与新增"竞对动态解读"卡片

### 竞对下钻详情页（CompetitorDetail，对比视角子页）

定位：竞对是"参照物"不是"资产"，详情页一切数据以 vs 我的酒店形式呈现，不存在中立单店视图。

- 入口统一：首页速览条、竞争圈矩阵行、竞对动态流事件、对比预警卡片、AI 解读中出现的每个竞对名均可点击进入（路由 `/circle/competitor/:competitorHotelId`，底部导航高亮=竞争圈）
- 页面结构：竞对基本信息（名称/集团/距离）→ 价格走势（竞对曲线 + 我的基线曲线叠加）→ 价差走势（近 7/30 日）→ 满房率与库存对比 → 周末溢价对比（"它 +15% vs 你 +8%"）
- 数据来源：compareService 逐竞对序列（M2 输出），零新增采集
- 硬边界：页面内不提供"添加此酒店到监控"入口；竞对只能来自竞争圈，防止心智回退到旧"监控工具"模式
- 与旧习惯兼容：原用户在"监控酒店"里看酒店历史图表的行为，由本页等价承接

## 二、竞争圈对比维度（Q3=C 全维度）

### 竞争圈页内容（CompetitorHub）

1. **价格对比矩阵（CompetitorMatrix）**：我 vs 每家竞对——同房型价差（±¥、±%）、近 7 次走势、当前排名（第几便宜）；每行可点击下钻竞对详情页
2. **竞对动态流（CompetitorEvents）**：时间线——谁、几点、涨/降多少（来源于采集 diff）；事件行可点击下钻
3. **库存对比（StockCompare，PRO）**：各家 soldOutRate 对比条 + "竞对满房而我低价"机会提示
4. **溢价模式对比（PRO）**：竞对周末/节假日溢价系数 vs 我的（历史均价 vs 平日均价，需 ≥4 周数据，不足显示"数据积累中"）
5. **价差走势（GapTrend，PRO）**：7/30 日滑动价差曲线 + "按当前价差到周末预计被超 X 元"推演

空态：无竞对时显示引导页，引导建圈（提升建圈率，与免费留存钩子策略一致）

### 预警规则（Q4=A 全局阈值制）

新增 AlertRule metric（enum 扩展）：

- `competitor_price_below_mine`：任一竞对对标房型价格低于我 X%（默认 5%，全局一个阈值）
- `competitor_soldout_chance`：竞对 soldOutRate ≥ X% 且我价格低于竞对（机会提醒，默认 80%）

对标房型匹配规则：同房型名精确匹配 → 名称包含匹配 → 兜底各家最低价房型。规则在预警设置页以开关+数值滑块呈现，不引入分竞对配置（二期可作 pro 差异点）。

## 三、后端新增服务

### `compareService.mjs`（新）

输入：monitorId + 竞对 ScrapeRecord 序列。输出：

- `priceCompareMatrix`：逐竞对价差、排名、近 7 次序列
- `competitorEvents`：调价事件时间线（相邻两次采集 minPrice/房型价 diff 超噪声阈值）
- `stockCompare`：各家 soldOutRate + 机会标记
- `weekendPremium`：溢价系数（我 vs 各竞对）
- `gapTrend`：滑动价差曲线 + 周末推演

新路由（挂在 monitor 路由下）：

- `GET /api/monitor/compare/:hotelId`：返回上述聚合（套餐门控：free 可看价格对比+动态流，库存/溢价/走势为 pro+）

### 预警扩展（alertService）

- metric enum 增加两个对比项；评估函数在每次 competitor 补采完成后跑对比规则
- Alert 文案模板："竞对「XX酒店」大床房 ¥289，低于你 ¥309 约 6.5%"
- 冷却沿用 cooldownMinutes 机制

### adviceCore 信号扩展（Q5）

- `extractSignalsFromCompare(compareData)` 新函数：竞对集体降价、我被超车次数、周末溢价差、机会窗口
- `buildPointAdviceCore` / `buildRangeAdviceCore` 接受 compare 信号作为额外输入
- AI 建议页新增"竞对动态解读"卡片（走现有积分计费）

## 四、Admin 同步重构（Q6=B）

### Dashboard 重设计（商家经营概览）

- 核心指标卡：活跃店家数（7 日有采集）、竞争圈覆盖率（有 ≥1 竞对的店占比）、对比预警触发数 TOP、AI 建议消耗积分
- 活跃店家列表：按最近采集时间排序，点击进酒店详情

### Hotels 页按店维度聚合

- 列表从"监控任务"改为"店家视角"：酒店名、所属店家、套餐、竞对数、最近对比预警、最近调价事件
- 筛选：套餐、有无竞争圈、预警活跃

### 其余 Admin 页

- Logs/Monitors 语义对齐（P1/P4 文案规范延续）
- Alerts 页支持展示新对比预警类型
- Plans 页无结构变化（对比分析门控作为套餐权益字段，见下）

### 套餐权益字段

`planDefinitions` 新增 `compareAnalyticsEnabled`（free=false? 由运营在 Admin 定，默认 free=true 价格对比+动态流，pro+ 全量）与 `competitorAlertEnabled`（默认 free=true，作为免费留存钩子）。

## 五、数据流与门控

```
scheduler 定时采集（主店+竞对，已有）
  └→ competitor 补采完成 → compareService 增量计算 → 落缓存（Redis，TTL 至下次采集）
       ├→ 竞争圈页（CompetitorHub）读取
       ├→ alertService 对比规则评估 → Alert 落库 → 决策中心预警 Tab
       └→ adviceCore 对比信号（AI 建议请求时计算）→ 决策中心 AI Tab
```

- 对比计算在采集回调后异步执行，不阻塞采集
- 缓存 key：`compare:{monitorId}`，采集完成后失效重算
- 所有对比接口走 `entitlements` 门控（与 competitorLimit 同模式）

## 六、测试与验收

- 后端：compareService 单元测试（价差/排名/事件/溢价计算）、对比预警触发与冷却、门控
- H5：我的酒店两 Tab 与竞争圈页组件契约、决策中心 Tab 结构、页面路由重定向、预警设置交互（延续 node --test 源码断言风格）
- Admin：Dashboard 指标计算、Hotels 聚合查询
- E2E：真实账号验证 添加→建圈→采集→看对比→收预警→问 AI 全链路
- 三端 build + LSP + PM2 健康

## 七、实施分期（一份 spec，分期交付）

- **M1 导航重构 + 我的酒店瘦身**：底部菜单改五项新导航（竞争圈/决策中心上线，预警/AI 旧入口重定向）；MonitorList+HotelDetail+Analytics 合并为我的酒店页（两 Tab：概览/历史）+ 路由迁移（纯前端，复用现有接口）；竞争圈页空态引导壳 + 决策中心壳（预警 Tab 先行迁移旧 Alerts）
- **M2 竞争圈对比分析**：compareService + CompetitorHub（矩阵+动态流+库存）+ 竞对下钻详情页（CompetitorDetail）
- **M3 对比预警**：metric 扩展 + 决策中心预警设置 + 触发链路
- **M4 预测+AI**：溢价模式 + 价差走势 + adviceCore 信号 + 决策中心 AI Tab（竞对动态解读卡片）
- **M5 Admin 重构**：Dashboard 经营概览 + Hotels 店维度聚合
- **M6 收尾**：旧页面删除、语义清扫、文档更新

## 八、明确不做

- 不改 API 已有路径的语义（新能力走新路由）
- 不动集合结构（AlertRule 仅扩 enum，可选字段新增不迁移）
- 不做分竞对预警配置（二期）
- 不引入前端图表新依赖（沿用现有图表方案）
- 不改登录/积分/订单体系
