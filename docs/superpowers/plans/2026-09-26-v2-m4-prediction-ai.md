# v2 M4 预测+AI —— 实施计划

spec：docs/superpowers/specs/2026-09-26-v2-m4-prediction-ai.md
执行方式：主会话直接执行（延续 M3 模式：TDD 红绿 + 分层提交，子代理有 40 分钟超时前科）

## Task 1：测试先行（RED）

`backend/test/v2M4PredictionAi.test.mjs`：

- buildWeekendPremium 纯函数：日聚合（同日多价取均价）、周末判定（day 0/6）、门槛（weekendSamples≥8 且 weekdaySamples≥16 → sufficient）、断档日不计入样本、双方充足/不足边界、除零保护
- buildGapTrend 纯函数：共同采集日对齐、最近 7/30 窗口、gap=comp-my、sufficient（≥4 共同日）、projectedWeekendGap 依赖 weekendPremium sufficient（否则 null）
- buildStockCompare 纯函数：rows 结构、机会标记口径（竞对 soldOutRate≥阈值 且 我价更低）、isMine 行
- adviceCore 消费 compareSignals：opportunityCount>0 → up 修正 + reasonSignals 含 compareOpportunity；collectiveDropCount≥2 → 降倾向修正 + compareCollectiveDrop；undercutCount>0 且主店中性 → hold + compareUndercut；无 compareSignals 行为与旧版一致（回归保护）
- aiRuleConfig competition 配置节默认值与 normalize 兼容
- entitlements：DEFAULT_PLAN_DEFINITIONS 含 compareAnalyticsEnabled（全 true）与 premiumCompareEnabled（free=false 其余 true）、mergePlanDefinition 合并
- monitor compare 路由：源码契约——premiumCompareEnabled=false 时响应删除 weekendPremium/gapTrends/stockCompare；Redis cacheGet/cacheSet/cacheDel 调用（key 含 userId+hotelId）；collectCompetitorPrices 落库后失效缓存（读 scrapeService 源码断言）
- 前端契约（读源码断言）：CompetitorHub 渲染溢价/走势/库存三卡与 PRO 占位、CompetitorDetail 消费 GapTrend、AiAdviceDetail 新路由存在、goAiDetail 跳新路由、DecisionHub 解读卡存在且无计费文案、formatBasisValue 对比类带 %

提交：`test: lock v2 M4 prediction and AI contracts`

## Task 2：compareService 三个纯函数（GREEN-1）

`backend/src/services/compareService.mjs` 追加：

- `buildWeekendPremium(myDailyAgg, compDailyAgg, options)`——门槛 weekendMinSamples=8, weekdayMinSamples=16（options 可覆盖，单测构造充足样本用）
- `buildGapTrend(mySeries, compSeries, options)`——窗口 windowDays=7 默认、projectedWeekendGap 依赖外部 weekendPremium 结果（参数传入）
- `buildStockCompare(myLatest, compRecords, options)`——机会阈值默认 80 与 M3 口径一致

纯函数无 IO。日聚合工具 `aggregateDaily(records)` 同文件导出（同日多采集点取均价，scraperecords 一天 30+ 条必需）。

提交：`feat: add premium gap and stock compare pure functions`

## Task 3：装配层 + Redis + 门控（GREEN-2）

`backend/src/routes/monitor.mjs`：

- buildComparePayload 扩展：聚合 26 天窗口（当前 limit(14) 不够 30 日走势，升到 limit(90) 后日聚合，兼顾性能——竞对逐家 findOne 保留），组装 weekendPremium（我 vs 各竞对）、gapTrends（逐竞对）、stockCompare
- GET /compare/:hotelId 与 /compare/:hotelId/competitor/:competitorHotelId 读缓存 `compare:{userId}:{hotelId}`，TTL 1800s；payload 组装后 cacheSet
- 门控：getUserEntitlements(req.user).premiumCompareEnabled=false 时 delete payload.weekendPremium/gapTrends/stockCompare（下钻路由裁剪 gapTrend 与该竞对溢价对比）
- `backend/src/services/scrapeService.mjs` collectCompetitorPrices 落库分支与缓存命中分支加 `cacheDel('compare:'+userId+':'+hotelId)`（try/catch 不阻断）

`backend/src/services/entitlements.mjs`：双字段默认值 + mergePlanDefinition。
Redis 工具已就绪（backend/src/config/redis.mjs cacheGet/cacheSet/cacheDel），不新装依赖。

提交：`feat: assemble premium compare with redis cache and gating`

## Task 4：adviceCore 消费 compareSignals + competition 配置（GREEN-3）

`backend/src/services/adviceCore.mjs`：

- buildFuture7dAdvice / buildPastRangeAdvice 解构 `options.compareSignals`（M3 已传未用，补上）
- 判定链插入竞对修正（主店信号优先）：opportunityCount≥opportunityMinCount → 方向 up、reasonSignals+=compareOpportunity；collectiveDropCount≥collectiveDropMinCount → 降倾向、reasonSignals+=compareCollectiveDrop；undercutCount>0 且 actionData.direction==='hold' → 文案 hold 谨慎化、reasonSignals+=compareUndercut
- summary/trend 注入竞对动态文案（「竞争圈 N 家中 M 家降价」「竞对 N 家高售罄且你价更低」）
- 阈值读 `options.competitionConfig`（aiRuleConfig competition 节，默认 opportunityMinCount=1 / collectiveDropMinCount=2 / undercutHoldEnabled=true）

`backend/src/services/aiRuleConfig.mjs`：DEFAULT_AI_RULE_CONFIG 加 competition 节 + normalize/merge 兼容。
`backend/src/routes/aiAdvice.mjs`：buildRangeAdviceCore 调用点补传 competitionConfig（ruleConfig.competition）。

提交：`feat: consume compare signals in advice core with competition config`

## Task 5：H5 前端（GREEN-4）

1. `frontend-h5/src/components/GapTrend.vue`（新，PRO 通用组件）：双曲线 SVG + 7/30 切换 + 周末推演行（null 时「溢价数据积累中，暂无法推演」）
2. `frontend-h5/src/components/StockCompare.vue`（新）：soldOutRate 对比条 + 机会标记行
3. `CompetitorHub.vue`：三卡接入（溢价系数行 / GapTrend / StockCompare），PRO 字段缺失渲染「升级专业版解锁」占位；溢价不足门槛显示「数据积累中·周末样本 X/8」
4. `CompetitorDetail.vue`：价差走势替换为 GapTrend 复用；新增周末溢价对比位（受门槛+门控）
5. `frontend-h5/src/pages/AiAdviceDetail.vue`（新）：路由 `/decision/ai/:hotelId`；酒店卡 + 竞对动态解读区（compareSignals 文案化）+ rangeAdvice/pointAdvice + 👍 反馈；请求竞态防护（requestSeq 范式）
6. `DecisionHub.vue`：goAiDetail 改跳 `/decision/ai/:hotelId`；`router/index.ts` 加路由 + `/analytics/:hotelId` 重定向指向新页；AI Tab 顶部加解读卡（无计费文案）
7. `formatBasisValue`（对比类 basis）：「竞对价格低于我为 30.5。」→「竞对价格低于你 30.5%」
8. `AdminPlans.vue`（H5）+ `admin/src/views/Plans.vue`（桌面）：两开关（基础对比分析 compareAnalyticsEnabled / 高级对比分析 premiumCompareEnabled）

提交：`feat: render prediction cards and fix ai advice detail route`

## Task 6：运行时验证（不发版不阻塞）

1. backend 全量 npm test（目标 165+新增全绿；api-smoke/syncIndexes 偶发竞争单跑复核）
2. H5 npm test + build；admin build
3. 真实数据验证（测试号 WYN4514502）：curl /api/monitor/compare → weekendPremium sufficient=false（7 周末样本）且 samples 计数正确；gapTrends 有共同日序列；stockCompare rows 机会标记与 M3 预警一致
4. free 临时用户：compare 响应无 PRO 字段；页面占位卡显示
5. Admin Plans 双开关保存回读；advice 接口含竞对解读文案（构造 compareSignals 场景或用测试号）
6. PM2 完整路径重启三端，新 PID/online/health v2.0.0；backend/public 同步提交
7. E2E 截图（playwright，超时则 API 层验证兜底）：Hub 三卡+占位、下钻走势、AI 详情页、解读卡
8. LSP error 诊断全部改动文件；工作区干净（city-codes 不混入）

## 验收清单

- [ ] buildWeekendPremium/buildGapTrend/buildStockCompare 单测全绿（含断档/日聚合/门槛边界）
- [ ] free 用户 compare 响应无 weekendPremium/gapTrends/stockCompare 字段
- [ ] Redis 缓存命中且竞对落库后失效（第二次请求 cacheGet 命中）
- [ ] adviceCore 三修正分支生效且无 compareSignals 时回归旧行为
- [ ] 竞对动态解读卡渲染（AI Tab + AiAdviceDetail）
- [ ] goAiDetail 死链修复，/analytics/:id 重定向到新详情页
- [ ] 溢价卡严格门槛：当前真实数据全部显示「数据积累中」
- [ ] Admin 双端 Plans 新开关可保存
- [ ] 三端测试/build/PM2/public 同步全过

## 风险与预案

- 26 天样本不满足 8 周末门槛 → 算法正确性靠单测构造数据验证，真实「数据积累中」即预期状态（约一周后测试号自动亮出）
- adviceCore 文案变化走 pageCache → 验收时 refresh=1 强刷
- compare limit(90) 性能 → 日聚合后纯内存计算，竞对逐家 findOne 不变，实测再调
