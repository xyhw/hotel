# v2 M4 预测+AI —— 设计 spec

日期：2026-09-26
状态：用户已确认全部决策点，待实施批准
权威设计：docs/superpowers/specs/2026-09-25-v2-reposition-design.md（M4 定义 + 竞争圈对比维度 + adviceCore 信号扩展章节）
前置：M1（导航重构）/ M2（竞争圈对比分析）/ M3（对比预警）已完成

## 决策点记录（2026-09-26 用户拍板）

| 决策点 | 结论 |
|---|---|
| Q1 溢价数据门槛 | **等数据积累，严格门槛**：周末样本 ≥8 且平日样本 ≥16 才显示系数；不足一律「数据积累中」；**不做「样本较少仅供参考」降级角标**。理由：当前仅一个测试账号有完整序列，单样本测算不可信，代码就绪、数据攒够自动亮出 |
| Q2 AI 详情页死链 | **A 方案**：新建 AiAdviceDetail 页（`/decision/ai/:hotelId`），修复 M1 遗留的 goAiDetail 死链（原 `/analytics/:id` 已被重定向回决策中心自身） |
| Q3 竞对动态解读卡片 | **A 方案**：AI Tab 顶部聚合卡片（深色卡），数据来自 advice range + compareSignals，下方保留原 overviewCards |
| Q4 套餐门控 | **双字段**：`compareAnalyticsEnabled`（free=true，价格对比+动态流）+ `premiumCompareEnabled`（free=false，溢价/价差走势/库存对比），Admin 双端可调 |
| 计费口径 | **整体后置**：M4 不做积分扣费、不做 aiAdviceMonthlyLimit 月度消费（现状为无消费者的欠账）；系统功能全部完成后统一梳理收费模块。M4 起新功能 UI 不带「消耗积分」文案 |

## 范围（对照 v2 spec M4 定义 + M2/M3 推迟项 + 调研发现）

### 一、compareService 纯函数扩展（GREEN 核心）

**1. `buildWeekendPremium(myDailyAgg, compDailyAgg, options)`**
- 输入：日聚合序列 `[{date, avgPrice}]`（同日多采集点先按日取均价，断档日不计入样本数）
- 周末判定：`dayjs(date).day()` 为 0 或 6（与 adviceCore `extractSignalsFromFuturePrices` 同口径）
- 输出：`{ myPremiumPct, compPremiumPct, diffPct, weekendSamples, weekdaySamples, sufficient }`
- **门槛：weekendSamples ≥8 且 weekdaySamples ≥16 → sufficient=true**，否则前端显示「数据积累中（周末样本 X/8）」
- 当前真实数据校验：测试号 WYN4514502 有 7 周末+19 平日样本，**不满足门槛** → 上线即「数据积累中」，符合「等数据多了再测算」

**2. `buildGapTrend(mySeries, compSeries, options)`**
- 共同采集日对齐（双方当日均有有效价），按日期升序，最近 7/30 日
- `gap[date] = compPrice - myPrice`（负 = 对方更便宜），返回 `{ series, latest, days, projectedWeekendGap }`
- 周末推演：`projectedWeekendGap = latestGap + (compPremiumPct - myPremiumPct)/100 × myPrice`，仅在 weekendPremium sufficient 时计算，否则 `null`（前端显示「溢价数据积累中，暂无法推演」）
- sufficient：共同采集日 ≥4 才有走势意义

**3. `buildStockCompare(myLatest, compRecords, options)`**
- 输出：`rows [{hotelId, name, soldOutRate, isMine, opportunity}]`
- 机会标记口径与 M3 `buildCompareAlertSignals` 一致：竞对 soldOutRate ≥80（可配）且我 minPrice 低于该竞对
- 数据来源：主店与竞对最新 ScrapeRecord 的 soldOutRate/rooms，零新增采集

### 二、装配层 + Redis 缓存 + 门控

- `buildComparePayload` 扩展：新增 `weekendPremium`（我 vs 各竞对逐家）、`gapTrends`（逐竞对）、`stockCompare`；下钻路由同样携带该竞对的 gapTrend 与溢价对比
- **Redis 缓存**：key `compare:{userId}:{hotelId}`（spec 原文 `compare:{monitorId}` 的等价实现——路由以 hotelId 寻址，userId+hotelId 才是唯一键），TTL 30 分钟；竞对落库（collectCompetitorPrices 落库分支与缓存命中分支）时 `cacheDel` 主动失效；Redis 不可用静默直查 Mongo（现有 cacheGet/cacheSet 语义，不发版不阻塞）
- **entitlements 双字段**：`compareAnalyticsEnabled`（默认全套餐 true）+ `premiumCompareEnabled`（free=false，pro/enterprise/api=true）；`mergePlanDefinition` 合并逻辑 + Admin 双端 Plans 页（frontend-h5 AdminPlans.vue + admin 桌面 Plans.vue）加开关
- **门控裁剪在后端做**：free 用户（premiumCompareEnabled=false）的 compare 与下钻响应**直接删除** weekendPremium/gapTrends/stockCompare 字段；前端对缺失字段渲染「升级专业版解锁」占位卡。避免 free 用户抓包可见数据

### 三、adviceCore 真正消费 compareSignals（补 M3 半接线）

M3 遗留：`buildRangeAdviceCore(..., { compareSignals })` 传了但函数体未消费（只透传给 LLM extra）。M4 补全：

- `buildFuture7dAdvice` / `buildPastRangeAdvice` 解构消费 compareSignals，判定链在主店信号之后插入竞对修正（优先级：主店信号 > 竞对修正）：
  - `opportunityCount > 0` → 方向修正 up（「竞对 N 家高售罄，你低价有机会」），reasonSignals += `compareOpportunity`
  - `collectiveDropCount ≥ 2` → 降倾向修正（「竞对集体降价」），reasonSignals += `compareCollectiveDrop`
  - `undercutCount > 0` 且主店信号中性 → hold 谨慎文案，reasonSignals += `compareUndercut`
- summary/action 文案注入竞对动态描述（本地规则引擎与 LLM 双通道受益）
- `aiRuleConfig` DEFAULT_AI_RULE_CONFIG 新增 competition 配置节：`{ opportunityMinCount: 1, collectiveDropMinCount: 2, undercutHoldEnabled: true }`，normalize 兼容读取（Admin 可调）

### 四、H5 前端

1. **CompetitorHub 三卡（PRO）**：溢价模式对比卡（逐竞对系数行，sufficient=false 显示「数据积累中·周末样本 X/8」进度）、GapTrend 价差走势卡（SVG polyline 双曲线延续范式 + 周末推演行）、StockCompare 库存对比卡（soldOutRate 对比条 + 机会标记）；free 显示「升级专业版解锁」占位卡
2. **CompetitorDetail 升级**：价差走势从近 7 日文本列表升级为 GapTrend 组件复用（7/30 切换）；新增周末溢价对比位（「它 +X% vs 你 +Y%」，同样受门槛与门控约束）
3. **AiAdviceDetail 新页**（`/decision/ai/:hotelId` 子路由，底部导航高亮=决策中心）：酒店卡 + 竞对动态解读区 + rangeAdvice/pointAdvice 原有结构 + 👍反馈按钮（复用 getAiAdviceDetail/saveAiAdviceFeedback 现有接口）；`goAiDetail` 改跳此路由，`/analytics/:hotelId` 旧重定向一并指向新页
4. **DecisionHub AI Tab 解读卡**：顶部深色卡片「🤖 竞对动态解读」（overview detail 的 compareSignals 文案化：集体降价/被超车/机会窗口/建议），无计费文案；下方原 overviewCards 不动
5. **formatBasisValue 打磨**（M3 遗留小项）：对比类预警 basis 推算文案「竞对价格低于我为 30.5。」→「竞对价格低于你 30.5%」（% 补齐、语序自然化）

## 明确不做（M4 边界）

- 不做积分扣费 / aiAdviceMonthlyLimit 月度消费（**收费模块整体后置**，系统功能完成后统一梳理；M4 起新功能 UI 不带计费文案）
- 溢价系数不做分级降级显示（「样本较少仅供参考」角标不做；不足门槛一律「数据积累中」）
- 不做竞对 future7d（另立后续里程碑）
- 不做分竞对预警配置（二期 pro 差异点）
- 不引入前端图表新依赖（SVG polyline 范式延续）
- 不动登录/积分/订单体系结构、不改既有 API 路径/集合/字段
- 不触碰 stash / city-codes / .env

## 测试与验收

- 后端：buildWeekendPremium 边界（门槛/断档/日聚合/周末判定/单竞对）、buildGapTrend（共同日对齐/窗口/推演 null 边界）、buildStockCompare（机会标记口径）、门控裁剪（free 响应无 PRO 字段，源码契约）、adviceCore 判定链消费 compareSignals（三修正分支）、Redis 缓存失效调用（源码契约）、entitlements 双字段合并
- H5：组件契约（node --test 源码断言风格延续）——Hub 三卡与 PRO 占位、AiAdviceDetail 路由与结构、解读卡、死链修复
- E2E（真实数据）：测试号 compare 接口验证 weekendPremium sufficient=false（7 周末样本 <8）且 gapTrends 有共同日序列；free 临时用户验证响应裁剪；Admin Plans 双开关保存回读；解读卡渲染；`/analytics/:id` 重定向到新详情页
- 三端 build + PM2 完整路径重启 + backend/public 同步 + 工作区干净

## 残余风险

- 严格门槛下当前无任何用户能看到溢价数字——算法正确性依赖单测+构造数据验证（真实环境「数据积累中」即预期状态，约一个自然周后测试号自动亮出）
- adviceCore 文案变化会经过 pageCache——已有 refresh 参数与 TTL 兜底，验收时注意强制刷新
