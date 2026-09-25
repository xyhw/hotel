# v2 M3 预警与决策信号重构 —— 实施计划

spec：docs/superpowers/specs/2026-09-25-v2-m3-alert-signal-redesign.md
执行方式：主会话直接执行（子代理两轮超时，TDD 红绿 + 分层提交）

## Task 1：测试先行（RED）
`backend/test/v2M3AlertSignal.test.mjs`：
- buildCompareAlertSignals 纯函数：房型匹配（同名/包含/兜底）、价差 pct 计算、机会标记（售罄率+我价更低）、无竞对/无房间返回空
- extractSignalsFromCompare 纯函数：集体降价（≥2 家同向）、超车次数、房型价差分布、机会窗口；空输入边界
- checkCompareAlerts 源码契约：在 collectCompetitorPrices 落库后被调用、free 放行（不断言 user.plan 排除）
- AlertRule enum 含两个新 metric（读模型源码断言）
- DecisionHub triggerOptions 含两个新触发项（读前端源码断言）
提交：`test: lock v2 M3 alert and compare signal contracts`

## Task 2：纯函数层（GREEN-1）
`backend/src/services/compareService.mjs` 加 `buildCompareAlertSignals(myLatest, compRecords, options)`。
`backend/src/services/adviceCore.mjs` 加 `extractSignalsFromCompare(compareData)`。
提交：`feat: add compare alert signals and advice signal extraction`

## Task 3：AlertRule enum + 默认规则（GREEN-2）
- `AlertRule.mjs` metric enum 追加两项
- `alertRuleDefaults.mjs` 加两条系统默认规则（全局阈值 5% / 80%，默认启用）
- `ALERT_TYPE_BY_METRIC` 加映射：competitor_price_below_mine → 'competitor_price'、competitor_soldout_chance → 'competitor_opportunity'
提交：`feat: extend alert rule metrics with competitor compare types`

## Task 4：触发链路（GREEN-3）
`alertService.mjs` 加 `checkCompareAlerts(userId, hotelId, latest)`：
- 查主店最新 + 竞对最新 ScrapeRecord（nearby 列表驱动）
- buildCompareAlertSignals 评估 → 命中规则 → 复用冷却与 Alert 落库
- free 放行（对比类指标）；失败隔离
`scrapeService.mjs` 在 collectCompetitorPrices 落库完成后调用（catch 不阻断）。
Alert 文案模板：`竞对「XX酒店」大床房 ¥289，低于你 ¥309 约 6.5%` / 机会类文案。
提交：`feat: trigger compare alerts after competitor scrape persistence`

## Task 5：adviceCore 注入 compare 信号（GREEN-4）
- buildPointAdviceCore / buildRangeAdviceCore 接受 compare 信号
- 读取 ruleConfig.competition / matchedBucket 配置位（现空置）融入建议口径
- aiAdvice 路由层：从 buildComparePayload 取 compareData 传入
提交：`feat: feed compare signals into advice core`

## Task 6：前端 DecisionHub（GREEN-5）
- triggerOptions 加 2 项（竞对价格低于我 x% / 竞对高售罄机会，阈值标签）
- 对比类预警卡片：竞对名+房型+价差+「看对手」跳下钻页
- 推送状态展示移除（统一站内通知口径）
提交：`feat: render compare alerts and triggers in decision hub`

## Task 7：运行时验证
- backend 全量 npm test
- 真实账号触发一轮竞对采集 → mongosh 验证对比 Alert 落库（basis 含竞对/房型/价差）
- 同日冷却：短时再触发一次，记录数不膨胀
- free 账号验证放行（建临时 free 用户或改 plan 后恢复）
- AI 建议接口验证含竞对信号（basis/refs 非空）
- PM2 完整路径重启 backend，验证 PID/online/health
- frontend-h5 / admin 测试 + build 回归；backend/public 同步
- 工作区干净，city-codes 不混入

## 验收清单
- [ ] 对比预警在竞对落库后触发，Alert basis 含竞对酒店与房型
- [ ] free 用户可收对比预警（主店类仍 pro+）
- [ ] 同日冷却不重复
- [ ] adviceCore 信号边界单测全绿
- [ ] AI 建议含竞对信号
- [ ] DecisionHub 两个新触发项 + 对比卡片可跳下钻
