# v2 M3 预警与决策信号重构 —— 设计 spec

日期：2026-09-25
状态：用户已确认范围，待实施
前置：v2.0 采集架构重构已完成（竞对房型数据随主采落库）

## 背景与问题

v2 主逻辑已变（竞对与主店地位一致、房型级数据落库），但预警与决策信号仍是旧架构：

1. **预警只有主店视角**：AlertRule 7 个 metric 全是主店自身指标；无对比类预警
2. **触发时机错位**：`checkAlerts` 只在主采完成后跑，且 `user.plan === 'free'` 直接 return（对比预警本应是免费留存钩子）
3. **决策信号太粗**：adviceCore 竞对信号只有 `nearbyAvg` 一个均价，房型级对标/竞对售罄率/逐日序列完全没用上；`ruleConfig` 里 `competition`/`matchedBucket` 配置位空置
4. **推送通道名存实亡**：近 30 天 249 条预警全部 skipped（无 openid / 模板未配置）。微信登录下线后该链路已不可达 —— 本轮**不动推送**，保持 skipped 兼容；智能体推送通道（hermes 等）另立后续里程碑

## 范围边界（用户确认）

- ✅ 预警链路重构（对比 metric + 触发时机 + free 放行）
- ✅ 决策信号重构（adviceCore 消费 compare 数据）
- ❌ 不做邮件、不做微信、不做智能体推送（`pushAlertNotification` 原样保留，预警可达性 = 站内未读）
- ❌ 不做分竞对预警配置（二期 pro 差异点）
- ❌ 不做新集合/字段迁移（AlertRule 仅 enum 扩展）

## 设计

### D1 AlertRule metric 扩展（enum 追加）

- `competitor_price_below_mine`：任一竞对对标房型价格低于我 X%（默认 5%，全局一个阈值）
- `competitor_soldout_chance`：竞对 soldOutRate ≥ X% 且我价格低于该竞对（满房机会提醒，默认 80%）

对标房型匹配：同名精确 → 名称包含 → 最低价兜底（复用 `matchCounterpartRoom`）。不引入分竞对配置。

### D2 触发链路重构：两个入口，按数据新鲜度分工

| 入口 | 触发点 | 覆盖 metric | 套餐 |
|---|---|---|---|
| `checkAlerts`（现有，保留） | 主采完成后 | 7 个主店类指标 | pro+ 不变 |
| `checkCompareAlerts`（新增） | **竞对补采落库完成后** | 2 个对比类指标 | **free 放行**（留存钩子） |

`checkCompareAlerts(userId, hotelId, latest)`：
- 查主店最新记录 + 该店 nearby 竞对的最新独立 ScrapeRecord（v2.0 已落库）
- 调纯函数 `buildCompareAlertSignals` 评估
- 命中规则 → 复用现有冷却（cooldownMinutes）/ label / Alert 落库链路
- 失败隔离：单竞对异常不阻断其他竞对与 nearby 写回（与 collectCompetitorPrices 一致）

### D3 纯函数 `buildCompareAlertSignals(myLatest, compRecords, options)`

无 IO，可单测。逐竞对：
- `matchCounterpartRoom` 取对标房型 → 算价差 pct（comp vs my，负数 = 对方更便宜）
- 竞对 soldOutRate + 我价对比 → 机会标记
- 返回 `signals[]`：`{ metric, competitorHotelId, competitorName, roomName, myPrice, compPrice, gapPct, soldOutRate }`
- 触发判定在调用层（配合 rule 的 operator/threshold），纯函数只出信号

### D4 决策信号重构：`extractSignalsFromCompare(compareData)`

注入 adviceCore，激活空置配置位：
- 竞对集体降价（≥2 家同向且超噪声阈值）
- 我被超车次数（竞对最低价低于我的家数）
- 房型级价差分布（我 vs 各竞对对标房型）
- 竞对售罄机会窗口（售罄率高且我价更低的竞对数）
- `buildPointAdviceCore` / `buildRangeAdviceCore` 接受 compare 信号作为额外输入；`ruleConfig.competition` / `matchedBucket` 配置位开始真正被读取
- 文案层（aiAdvice 路由）把信号渲染进"竞对动态解读"要点

### D5 前端（DecisionHub）

- `triggerOptions` 加 2 项：竞对价格低于我 x%、竞对高售罄机会
- 对比类预警卡片：竞对名 + 房型 + 价差 + 「看对手」按钮跳 `/circle/competitor/:id`（入口统一）
- 规则默认值随 `ensureBaselineAlertRules` 下发（对比类默认启用、全局阈值）

### D6 推送可达性如实化（最小改动）

Alert 落库链路保持原样（pushAlertNotification 仍 skipped 兼容）；前端预警卡片不展示"微信推送状态"，统一呈现为站内通知。智能体推送通道另立里程碑对接。

## 验收

- 对比预警能在竞对落库后触发（真实账号验证 Alert 落库 + basis 含竞对/房型）
- free 用户能收对比预警（主店类指标仍 pro+）
- 同日冷却生效，不重复落库
- adviceCore 单测：compare 信号边界（无竞对/无房间/集体降价/机会窗口）
- AI 建议输出含竞对动态解读要点（非必需可见文案，信号注入即可）
- 三端测试绿、build 通过、PM2 健康
