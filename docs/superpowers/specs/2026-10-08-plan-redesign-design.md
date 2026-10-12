# 酒店雷达套餐重设计 · B 阶段（技术诚实化）设计文档

- **日期**：2026-10-08
- **状态**：待用户批准（HARD-GATE：批准前不动手实现）
- **形成方式**：与用户多轮 brainstorm 逐项拍板
- **关联**：`2026-10-08` 系统功能验证报告（问题清单 P1-A 虚字段、P1-B 判定统一被本设计吸收）

---

## 1. 背景与问题

现状套餐体系经全量取证，存在四类结构性问题：

1. **4 档中 `api` 档 0 用户**，且商业逻辑漏洞（`creditCostMonthly=0` 却拿最大配额）。用户已拍板删除。
2. **13 个套餐字段中 4 个装饰性**（`aiAdviceMonthlyLimit`/`advancedAlertEnabled`/`multiChannelEnabled`/`compareAnalyticsEnabled` 无执行点），3 个零区分度（`competitorLimit` 3/3/3/3、`compareAnalyticsEnabled` 全 ✓、`multiChannelEnabled` 全 ✗）。
3. **三套硬编码绕过套餐定义**：`alertService.mjs:537`（free 直接 return）、`monitor.mjs:187`（enterprise/api 豁免日限额）、`aiAdvice.mjs:22`（`planRank` 字符串判定）。
4. **四套判定入口并存**：`entitlements` 字段（权威）、`requirePlan('pro','enterprise','api')`（`monitor.mjs:173`、`reports.mjs:25/40`，不读 DB 定义）、`planRank`、硬编码 plan 字符串比较。

生产 DB `systemconfigs.admin.planDefinitions` 已被管理员保存覆盖 4 条，实际生效值与代码默认值偏差 8 处。

真实用户分布：`free:4`、`pro:19`、`enterprise:3`、`api:0`；`alertrules` 901 条（含每用户种子的 5 条系统预设 + 种子「默认规则」）；`alertPushMode` 仅 1 人设 `both`。

**定位重构**（用户核心指示）：系统从「多店价格监控」转向「围绕竞争圈的定价决策助手」，未来主交互阵地在企微。**专业版是主力营收档，连锁版只是能力上限，不指望销量。**

---

## 2. 目标与非目标

#### 目标
1. 三档制：免费（体验漏斗）→ 专业（主力营收）→ 连锁（能力上限）。
2. 17 个套餐字段 **100% 有真实执行点**，删除全部装饰字段与硬编码绕过。
3. 判定入口从 4 套收敛为 1 套（全部走 `entitlements`）。
4. 权益按 8 个用户场景组组织，覆盖系统全部模块（采集/竞争圈/深度分析/告警/AI/触达/报表/容量）。
5. 存量 26 用户全部无感或增益，901 条告警规则 grandfather 不回收。

#### 非目标（红线，见 §11）
- 不动 A 阶段定价（`creditCostMonthly` 维持 0/99/999）。
- 不增加采集频率、不改调度/通道顺序/请求间隔/冷却/并发、不削弱反爬。

---

## 3. 三档定位与命名

| 档位 | 内部代码 | 定位 | 价格（B 阶段不动） |
|---|---|---|---|
| 免费版 | `free` | 用得起但用不爽 → 体验漏斗；企微私聊闭环 | 0 积分/月 |
| **专业版** | `pro` | **主力营收档**，单体酒店运营者完整工作台 | 99 积分/月 |
| 连锁版 | `enterprise`（内部代码不变） | 能力上限，显示名从「企业版」改「连锁版」 | 999 积分/月 |

- `api` 档整体删除：`PLAN_CODES` 移除、`DEFAULT_PLAN_DEFINITIONS` 删除 api 条目、全库 grep `'api'` plan 字面量逐一清理（0 用户，零迁移）。
- 显示名改动点：`aiAdvice.mjs buildPlanPayload` 的 `label`、`frontend-h5/src/pages/Profile.vue` 档位映射、admin 套餐管理页文案。

---

## 4. 权益总表（8 组 × 3 档，用户场景语言）

### G1 监控规模
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| 我的酒店数 | 1 | 3 | 20 |

### G2 采集时效（间隔维持现值，零采集压力变化）
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| 采集间隔 | 60 分钟 | 30 分钟 | 20 分钟 |
| 立即采集 | 5 次/日 | 50 次/日 | 200 次/日 |

> 变更：免费版从「完全禁止手动刷新」（`requirePlan` 拦截）改为 5 次/日——体验漏斗的一部分；连锁版从「豁免不限」改为 200 次/日上限。

### G3 竞争圈（核心卖点）
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| 竞争圈家数 | 3 | **5** | 10 |
| 跨集团圈选 | ✗ 仅本集团 | **✓** | ✓ |
| 自定义权 | ✓ 每店每周 1 次 | ✓ 不限 | ✓ 不限 |

### G4 数据深度
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| 库存字段 `stockFieldVisible` | ✗ | ✓ | ✓ |
| 高级对比（`weekendPremium` 周末溢价 / `gapTrends` 价差走势 / `stockCompare` 库存对比） | ✗ | ✓ | ✓ |

### G5 告警（全员都有，差别在生效规则数）
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| 告警功能 | ✓ | ✓ | ✓ |
| **生效规则数上限**（`enabled=true` 总数，不分预设/自定义） | **3** | **5** | 20 |
| 自建自定义规则 | ✗（仅系统预设可选） | ✓ | ✓ |
| 推送方式 | 应用内 + 企微私聊 | + 群消息 | + 群消息 |

> 口径为用户拍板：**「生效规则」= enabled=true 的规则总数**。免费版从 5 条系统预设中最多启用 3 条。

### G6 智能
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| AI 收益研判（LLM 增强） | **5 次/月**（体验） | 150 次/月 | 900 次/月 |
| AI 日报 | ✗ | ✓ | ✓ |
| 决策中心 | ✓ 全员可见（升级广告位，不单独门控） | ✓ | ✓ |

### G7 触达通道（企微为主阵地）
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| **企微私聊通知**（组织共享机器人 + `AibotIdentity` 口令配对） | **✓** | ✓ | ✓ |
| 群消息通知（`AibotBinding` 一店一群 webhook） | ✗ | ✓ | ✓ |
| 「群 + 私聊」双通道（`alertPushMode='both'`） | ✗ 锁定仅私聊 | ✓ | ✓ |
| 自建机器人（`AibotBot shared=false`） | ✗ | 1 个 | 3 个 |
| 公众号模板消息 / 飞书 webhook / 邮件 | ✗ | ✓ | ✓ |

> 免费版在企微里体验完整闭环：配对口令 → 私聊收告警 → 私聊查价（`aibot` 交互指令不门控）。升级钩子 = 告警进工作群 + 自建机器人。

### G8 报表
| | 免费 | 专业 | 连锁 |
|---|---|---|---|
| 日报 | ✓ | ✓ | ✓ |
| 周报 / 月报 | ✗ | ✓ | ✓ |

---

## 5. 字段层规范（17 字段，100% 有执行点）

### 5.1 保留（7 个已真执行）
| # | 字段 | free / pro / enterprise | 执行点 |
|---|---|---|---|
| 1 | `creditCostMonthly` | 0 / 99 / 999 | `creditService.calculatePlanCreditCost` |
| 2 | `hotelLimit` | 1 / 3 / 20 | `hotels.mjs L273-275` |
| 3 | `monitorIntervalMin` | 60 / 30 / 20 | `scheduleHelper.getScrapeIntervalMinAsync` → `scheduler.mjs:133` |
| 4 | `instantScrapeDailyLimit` | 5 / 50 / 200 | `monitor.mjs:186-196`（**删除 :187 enterprise/api 豁免**——B2.5 已删，连锁 200/日生效） |
| 5 | `stockFieldVisible` | false / true / true | `monitor.mjs 220/285/429` + `aiAdvice.mjs 592/745` + **B4 补漏**：compare payload `competitorRooms`/`myRooms` 库存裁剪（`stripStockFields`，防抓包） |
| 6 | `premiumCompareEnabled` | false / true / true | `monitor.mjs 686/731`（`stripPremiumFields` + 竞对下钻） |
| 7 | `competitorLimit` | 3 / **5** / **10** | `scrapeService.mjs 401/465/736` |

### 5.2 激活（2 个装饰字段接上执行）
| # | 字段 | free / pro / enterprise | 新执行点 |
|---|---|---|---|
| 8 | `aiAdviceMonthlyLimit` | 5 / 150 / 900 | `applyLlmAdviceIfEnabled` 配额检查（见 §6.1） |
| 9 | `multiChannelEnabled` | false / true / true | 现阶段仅企微通道实装；本字段为公众号/飞书预留通道的档位开关（通道注册表 + SystemConfig 后台配置 + admin API，通道接入后发送前检查生效）——**B2.4 已完成**：`notifyChannels.mjs` 注册表 + `admin.channels` 配置 + `GET/PUT /api/admin/channels` + `canUseChannel` 契约 |

### 5.3 新增（8 个）
| # | 字段 | free / pro / enterprise | 执行点 |
|---|---|---|---|
| 10 | `competitorCrossBrandEnabled` | false / true / true | `hotels.mjs:236` 同集团校验改读此字段（替换硬编码报错） |
| 11 | `competitorChangeCooldownDays` | 7 / 0 / 0 | `PUT /monitor/:hotelId/competitors` 冷却校验（见 §6.2） |
| 12 | `alertActiveRuleLimit` | 3 / 5 / 20 | `POST/PATCH /alerts/rules` 新建/启用时 `countDocuments({userId, enabled:true})` 校验 |
| 13 | `alertCustomRuleEnabled` | false / true / true | `POST /alerts/rules` `isSystem:false` 时 free 拒绝（403 + 升级提示） |
| 14 | `aiDailyReportEnabled` | false / true / true | `aiDailyReportService.generateDailyReport` 入口短路 |
| 15 | `wecomBotLimit` | 0 / 1 / 3 | `POST /aibot/bots` `countDocuments({userId, shared:false})` 校验（共享机器人不占额度） |
| 16 | `wecomGroupNotifyEnabled` | false / true / true | `POST /aibot/bindings` 拒绝 + `alertMode='both'` 保存拒绝 + `alertService` 发送时 free 强制 `mode='private'` |
| 17 | `reportsAdvancedEnabled` | false / true / true | `reports.mjs` weekly/monthly（**替换 `requirePlan`**）——**B2.5 已完成**（403 `reports_not_enabled`，过期档按 free 结算） |

### 5.4 删除
- 字段：`compareAnalyticsEnabled`（全 true 冗余）、`competitorManageEnabled`（语义被冷却字段接管）、`advancedAlertEnabled`（语义被 #12/#13 接管）。
- 档位：`api` 整体。
- 硬编码：`alertService.mjs:537` free return、`monitor.mjs:187` 豁免、`aiAdvice.mjs:22` `planRank` 门控语义（保留 rank 仅作 UI 徽章）。

---

## 6. 关键计数语义

### 6.1 AI 研判配额（`aiAdviceMonthlyLimit`）
- **计数点**：`applyLlmAdviceIfEnabled`（`aiAdvice.mjs:715`、`monitor.mjs:395`、日报链路共用）。签名增加 `user` 参数。
- **规则**：LLM 实际调用（**缓存命中不计数**，`RangeAdviceCache` TTL 600s 且跨用户共享——命中即省成本，用户受益）；按 `OperationLog` 配方 `action:'ai.advice.generate'`，月窗口 `createdAt >= monthStart` 计数。
- **同日去重**：每 `(userId, hotelId, day)` 首次生成记 1 条（查当日同店已有日志则不重复记），避免反复刷新烧配额。
- **超额行为**：不报错、不拦页面——**跳过 LLM 增强，返回规则版建议**（`analyzeAdvice` 产物）+ 附「本月 AI 研判次数已用完，升级专业版」提示。规则版建议永远免费。
- **数值推导**：pro 150 ≈ 3 店 × 30 天日报（90）+ 手动查看余量；chain 900 ≈ 20 店同公式。数值 admin 可调（`planDefinitions` 在 DB）。

### 6.2 竞争圈自定义冷却（`competitorChangeCooldownDays`）
- **计数点（B2.2 已实现，采用 MonitorList 既有字段）**：`PUT /monitor/:hotelId/competitors` 成功后写 `competitorNextAdjustAt`（既有字段，无需新增 OperationLog——旧硬实现已用此字段，档位化即读）。
- **校验（已实现）**：free（7 天）时，若 `competitorNextAdjustAt` 在未来则 429 + 「X 天后可再修改」（`code:'competitor_cooldown'`）；pro/chain 冷却 0 天不校验且写入时清空旧硬编码遗留标记。
- **范围**：按店冷却（每店每周 1 次）；新建酒店时系统自动派默认圈（`nearbyCandidates` 前 N 家）不算修改。pro/chain 为 0 = 不限。
- **口径统一（已实现）**：`hotels.mjs` PUT 同集团校验读 `competitorCrossBrandEnabled`；关闭时报「当前套餐仅支持本集团竞争圈对比，升级专业版可跨集团圈选」（`code:'cross_brand_not_allowed'`）。爷爷条款：存量已选跨品牌店保用，仅拦新增。候选搜索层（GET searchNearbyCrossBrand）不动，前端 `Competitors.vue` 按字段过滤展示。

### 6.3 生效规则口径（`alertActiveRuleLimit`）
- **口径**：`enabled=true` 的规则总数，不分 `isSystem` 预设/自定义来源。
- **执行**：`POST /alerts/rules`（新建）与 `PATCH /alerts/rules/:id`（把 disabled 改 enabled）前 `countDocuments({userId, enabled:true})` ≥ 上限则拒绝。
- **免费版**：另受 `alertCustomRuleEnabled=false` 约束，`isSystem:false` 的新建直接拒绝；从 5 条预设中最多启用 3 条。
- **种子规则（B2 已实现预算制）**：`ensureBaselineAlertRules` 按档位 `alertActiveRuleLimit` 分配启用预算——免费版种子 3 条系统预设启用（其余停用）且不种「默认规则」；专业版 5 条系统预设启用（满限）+「默认规则」种子为停用态；连锁版 5+1 全启用。同时废除系统规则“复活”回写（旧实现每次列表把 5 条系统规则强制置回 enabled:true，与计数门控直接冲突）；存量用户已生效规则一律不动（§9 grandfather）。

---

## 7. 判定入口统一（4 套 → 1 套）

| 现状 | 改法 |
|---|---|
| `requirePlan('pro','enterprise','api')` @ `monitor.mjs:173`（refresh） | **删除中间件**，改为：登录 + `instantScrapeDailyLimit` 配额校验（free 5/日自然生效）——**已完成**（B2.5 顺带：中间件删除，free/pro/连锁均按档位日配额计；豁免同删，连锁 200/日生效） |
| `requirePlan(...)` @ `reports.mjs:25/40`（周/月报） | 删除，改读 `reportsAdvancedEnabled`——**已完成**（B2.5：403 `reports_not_enabled`，过期档按 free 结算） |
| `alertService.mjs:537` free 直接 return | **删除**，告警全员生成；发送按 §5.3 #16 通道门控——**已完成**（B2.1） |
| `monitor.mjs:187` enterprise/api 豁免日限额 | 删除豁免，配额字段直接生效（连锁版 200/日）——**已完成**（B2.5） |
| `aiAdvice.mjs:22` `planRank` 门控语义 | `buildPlanPayload` 改读 entitlements：`overviewLimit = hotelLimit`、`canSwitchHotel = hotelLimit>1`、`canSeeFullDetail = true`（由 AI 配额门控深度）、`canSeeAllOverview = true`；`planRank` 仅保留 UI 徽章用途——**已完成**（B3） |
| `middleware/auth.mjs:91` `requirePlan` 实现 | 全库无引用后删除导出——**已完成**（B3：定义已删，src 零调用） |
| **孤儿检查** | grep `'api'`、`'enterprise'` plan 字面量（路由/服务/前端）逐一确认清理——**已完成**（B3：仅剩 scraper transport 模式 'api'（与档位无关）与 Order 历史订单枚举（注释标注），前端零残留） |

---

## 8. 前端改动点（页面级）

| 页面 | 改动 |
|---|---|
| `Profile.vue` | 套餐页按 8 权益组渲染三档对比；`enterprise` 显示名「连锁版」——**✅ B4 完成**：卡片式 4 列对比网格（8 权益组 × 16 字段全覆盖），高亮当前档列 + 「当前」徽章，表头带价格行，非连锁版显示升级 CTA → `/orders` |
| `Competitors.vue` | 免费版文案从「不支持自定义」改为「每店每周可修改 1 次」+ 冷却剩余天数提示；已选 `x/competitorLimit`；跨品牌候选按 `competitorCrossBrandEnabled` 过滤 + 升级占位——**✅ B3 完成**（competitorManageEnabled 删除时一并落地） |
| `RobotNotice.vue` | 「我的机器人」「群内交互机器人」「一店一群」→ 免费版升级占位（存量只读展示）；「组织共享机器人」「单聊配对」→ 全员开放；「群+私聊」选项免费版锁定——**✅ B4 完成**（存量机器人隐藏更换凭证/删除、保留二维码；添加机器人门 canUseBot；一店一群 free 整区占位+操作隐藏；单店弹窗群+私聊锁「专业版权益」） |
| `NotifySettings.vue` | 默认通知方式免费版锁定「仅私聊」；采集播报频率免费版仅「不播报(仅告警)」可选，every/daily 升级占位（daily = AI 日报，free 关）——**✅ B4 完成**（未选中的 every/daily 显示「专业版」占位+点击 toast；群+私聊锁「专业版」标签） |
| `CompetitorHub.vue` / `CompetitorDetail.vue` | 升级占位文案沿用现有 `premiumCompareEnabled` 机制，微调话术——**✅ B4 完成**（Hub 三处占位本既有未动；Detail 页补 free 且 weekendPremium 被后端裁剪时的升级占位卡，PRO 恒有数据对象不误伤；价差走势 free 退化本地对齐保持） |
| `AdminPlans.vue` + `services/admin.ts` | 套餐编辑页 17 字段（新增 8 个可编辑字段，删 3 个旧字段，移除 api 档 tab）——**✅ B1 完成** |
| `services/hotels.ts` / `profile.ts` | `competitorLimit`/`hotelLimit` 类型与注释同步——**✅ B1/B3 完成**（B4 又加 `ProfileEntitlements` 17 字段接口 + `credits.ts` `getPlanDefinitions`） |
| `AiAdviceDetail.vue` | （B4 补充）AI 月配额用尽时 `llmMeta.quota` 升级提示条 + 去升级按钮，规则版建议照常展示页面不报错——**✅ B4 完成** |

---

## 9. 存量迁移与 grandfather 策略

| 对象 | 策略 | 结果 |
|---|---|---|
| 19 个 pro 用户 | 竞争圈 3→5、解锁跨集团、AI 上限落纸（150 永不触及）、生效规则 ≤5 仅限制**新建/再启用** | 净增益，无痛 |
| 3 个 enterprise 用户 | 显示名改「连锁版」、竞争圈 3→10、立即采集从豁免不限改 200/日（远超真实用量） | 净增益 |
| 4 个 free 用户 | 告警从 **0 → 3 条预设**、AI 5 次/月、竞争圈周改 1 次、企微私聊保留、手动刷新 5 次/日（新增） | 大增益 |
| 901 条 `alertrules` 存量 | **一律不回收、不强制停用**；仅限制新建/再启用操作（达到上限时拒绝） | 不倒退 |
| 免费版存量自定义规则（含种子「默认规则」） | grandfather 保留生效；不可新建 | 不倒退 |
| 免费版存量 `AibotBinding`（若有） | 保留现有群绑定收发；不可新建 | 不倒退 |
| `users.plan` 值 | 不动（free/pro/enterprise 代码全部保留有效） | 零迁移 |
| DB `planDefinitions` | 一次性迁移脚本：写入 17 字段规范值 × 3 档、删 api 条目；**先 dry-run 输出 diff 报告**，确认后执行；备份原值 | 见 B1 |

**迁移前核对**（只读脚本，B1 第一步）：按用户聚合生效规则数、竞争圈家数、自建机器人数、群绑定数，输出 grandfather 面积确认单。

---

## 10. 实现顺序与验收

### B1 地基（字段与数据）
1. `entitlements.mjs`：17 字段默认值重写、`PLAN_CODES` 删 `api`、删除 3 个废弃字段、`normalizePlanDefinition` 增补 8 个新字段归一化。
2. 只读核对脚本（§9）。
3. `planDefinitions` 迁移脚本（dry-run → 执行）。
4. admin 套餐编辑页 17 字段（`admin.ts` + `AdminPlans.vue`）。
5. `getPlanDefinition('api')` 防御：返回 free 兜底 + console 警告（防止脏数据）。
- **验收**：三档定义读取正确；`api` 查询安全兜底；admin 页可编辑 17 字段；核对报告人工过目。

### B2 执行点接入（纯门控，不动采集调度）
1. `alerts.mjs`：`alertActiveRuleLimit` + `alertCustomRuleEnabled` 校验（新建 + 启用两个入口）。
2. `aibot.mjs`：`POST /bots` 按 `wecomBotLimit`；`POST /bindings` 按 `wecomGroupNotifyEnabled`；`alertMode='both'` 保存按字段拒绝。
3. `hotels.mjs`：`PUT competitors` 冷却 + 跨品牌校验（替换硬编码）——**B2.2 已完成**（含爷爷条款、429 `competitor_cooldown`、修复旧代码 normalize 默认截断 3 家导致 pro/chain 无法存满 5/10 家的静默 bug）。
4. `aiAdviceLlm.mjs`：`applyLlmAdviceIfEnabled` 接 `user` 参数 + `aiAdviceMonthlyLimit` 配额 + `OperationLog` 计数。——**B2.3 已完成**（仅真实 LLM 调用计数：缓存命中/LLM 未启用不查不记；月窗口按北京时间自然月；同 (user, hotel, 自然日) 去重防刷；超额回退规则版建议 + `llmMeta.quota` 升级提示，页面不报错；调用点 monitor.mjs / aiAdvice.mjs / 日报链路（buildDetailForHotel 内）全接）。
5. `aiDailyReportService.mjs`：`aiDailyReportEnabled` 入口短路。——**B2.3 已完成**（`skipped: 'plan_disabled'`；经 `deps.getEntitlements` 注入保持轻量 stub 测试模式；过期付费档按 free 结算无日报）。
6. 通知出口：企微单实装；公众号/飞书为预留通道（通道注册表 + 后台配置，`multiChannelEnabled` 为档位开关，通道接入后生效；邮件无实现不列入）。——**B2.4 已完成**（`services/notifyChannels.mjs` 注册表：企微 webhook/aibot 两实装基础通道 + 公众号/飞书预留；SystemConfig `admin.channels` 持久化；admin API `GET/PUT /api/admin/channels(/:code)`（requirePermission admin.settings.manage）；发送前统一契约 `canUseChannel(user, code)`：not_implemented → channel_disabled → 档位 multiChannelEnabled（基础通道不受档位开关约束）；本阶段不实装发送、不动现有企微出口）。
7. `alertService.mjs`：free 强制 `mode='private'`（群通道跳过）。——**B2.1 已完成**（`pushAlertNotification` groupAllowed 门控，deps 注入 + 缺省回退 legacy；aibot 侧 both 模式三处接 `wecomGroupNotifyEnabled` 同步拦截）。另：`reports.mjs` weekly/monthly 已删 `requirePlan` 改读 `reportsAdvancedEnabled`（403 `reports_not_enabled`，过期档按 free 结算）；`monitor.mjs` POST /refresh 已删 enterprise/api 次数豁免（连锁 200/日同样生效）并清理 requirePlan 死参数 'api'。——**B2.5 已完成**。
- **验收矩阵**（free/pro/chain 三个测试账号 × 8 权益组）：
  - free `POST /alerts/rules` → 403 升级提示；启用第 4 条预设 → 429
  - free `POST /aibot/bots` → 403；`POST /aibot/bindings` → 403；`alertMode='both'` 保存 → 403
  - free 7 天内第 2 次改竞争圈 → 429 带剩余天数；跨品牌候选保存 → 403
  - free 第 6 次 AI 研判 → 规则版建议 + 升级提示（页面不报错）
  - free 告警 → `Alert` 记录生成 + 私聊送达（配对前提下），无群发送
  - pro 第 6 条生效规则 → 429；pro 自建第 2 个机器人 → 403
  - pro 周报/月报 200；free 403 升级提示
  - 三档 `GET /api/auth/me` 返回 17 字段 entitlements 全量

### B3 判定统一（§7 全表）——**已完成（2026-10-08）**
- **验收**：`grep requirePlan` 全库 0 命中 ✓（middleware 定义已删，src 无调用；Order.plan enum 保留 'api' 仅历史订单兼容）；`alertService` 无 `plan === 'free'` 比对 ✓（B2.1）；`monitor.mjs` 无豁免 ✓（B2.5）；`buildPlanPayload` 无 rank 门控语义 ✓（改读 entitlements：overviewLimit=hotelLimit、canSwitchHotel=hotelLimit>1、深度字段恒 true；过期付费档按 free 结算；planRank/label 仅 UI 徽章且 'api' 死分支已清）；另完成：competitorManageEnabled 过渡字段全链路删除（后端 entitlements/auth/hotels + 前端 Competitors.vue/hotels.ts/profile.ts，free 改冷却约束）；planMap 直读模式统一（aiAdvice 3 处 + monitor 2 处 → getUserEntitlements，堵过期 pro 持续享 pro 视图权益的泄漏）；新增 `test/planB3Cleanup.test.mjs` 12 用例，全量 721/721 通过；vite build 通过。

### B4 前端（§8 全表）——**已完成（2026-10-08），待生产重启 + 人工目检**
- **数据源补缺**（修复 B1 验收缺口：`/api/auth/me` 实际不含 17 字段 entitlements）：`auth.mjs` 抽 `toUserPayload`（login 复用）+ `/me` 响应加 `entitlements`（`getUserEntitlements`，过期付费档按 free 结算）；`credits.mjs` 新增 `GET /plans`（authenticate）返回三档 17 字段全量（Profile 对比卡数据源）。测试 +3（ENTITLEMENT_KEYS 16 键契约 / 过期 pro 按 free / plans 三档），全量 **724/724**。
- **基础设施**：`services/profile.ts` 加 `ProfileEntitlements`（17 字段）接口；新建 `src/composables/usePlanGate.ts`（模块级共享 state、loadOnce 去重、`isFree`/`canUseBot`/`canGroupNotify`/`canAiDaily`、**fail-open**——entitlements 未拉到不锁 UI（ready 前全部放行），真实拦截由后端 403/429 兼底；`UPGRADE_HINT` 统一话术）。
- **逐页改造**：NotifySettings（群+私聊锁「专业版」标签；播报频率 free 仅 alerts_only，every/daily 未选中显示「专业版」+点击 toast）；AiAdviceDetail（`llmMeta.quota.exhausted` → ⚠️ 提示条 + 去升级按钮，规则版建议照常展示）；RobotNotice（存量只读、canUseBot/canGroupNotify 门控、群+私聊锁「专业版权益」；组织共享/单聊配对不动）；Profile（三档对比卡 8 权益组 × 16 字段、高亮当前档、连锁版名、升级 CTA）；CompetitorDetail（free 且 weekendPremium 被裁剪 → 升级占位卡）。
- **验证**：`vite build` ✓（dist 由 express.static 直读实时生效）；`vue-tsc` 14 既有错误零新增（改动 5 页零错误）；后端全量 724/724。
- **验收**：免费/专业测试账号逐页目检（冷却提示、升级占位、锁定态、8 权益组套餐页、连锁版显示名）——首轮人工目检反馈已修复，见下。

### B4.1 验收反馈修复（2026-10-09 上午）——**已完成，已上生产（restarts 53→54）**
- **① 立即采集弹窗体现免费次数**：`POST /monitor/refresh` 成功响应携带 `quota {limit, used, remaining, resetAt}`（对齐 `llmMeta.quota` 口径，用于+1 为本次）；429 文案改「今日立即采集次数已用完（N 次/日），升级专业版/连锁版可解锁更多次数」（经 `entitlements.code` 判定，替换原 `req.user.plan === 'pro'` 直读）；前端 `HotelWorkspace.rescrapeNow` 弹窗拼「今日还剩 x/y 次」。
- **② 免费版库存占位 + 堵两处泄漏**：发现 compare payload 的 `competitorRooms`/`myRooms` 携带 stock/status 对 free 直接透传（仅 detail/history 经 sanitizeRecord 裁剪，compare 侧漏）→ `getComparePayloadWithCache` 接 `stripStockFields`（对齐 sanitizeRoomList 语义：删 stock、紧张类 status 清空、'有房' 保留，防抓包）；前端 HotelWorkspace 三处（今日房型行/历史日聚合「峰值售罄/库存宽松」/采集流水「售罄率 ?? 0 显示假 0%」）与 CompetitorDetail 房型库存，由静默隐藏/假数据改为「专业版」升级占位（点击跳 /orders，PRO 恒有数据对象不误伤）。
- **测试**：notifyChannels 429 用例断言更新（新文案 + quota.exhausted）+ 新增首次成功 quota 用例；planB3Cleanup 新增 stripStockFields 单元用例（裁剪语义/不越界/不篡改原 payload）。全量 **749/749**（含并行会话新增 ctripSession/wecomBotService 用例），vite build ✓，vue-tsc 14 既有零新增。

### B4.2 第二轮验收反馈修复（2026-10-09 下午）——**已完成，已上生产（restarts 54→55）**
- **① 免费版库存占位形态迭代**：房型行右侧「专业版」文字 tag（语义不明 + 挤布局 ~56px）→ 列表底部提示行（用户否决）→ **最终方案：锁图标**（`<van-icon name="lock" @click="toastStockUpgrade">`，13px 橙色，位置即原库存 tag 位，freemium 通用语义）；历史日行占位统一「库存 · 专业版」。
- **② 竞争圈速览店名撑破价差**：根因是 CSS grid 经典坑——`.comp-strip/.comp-list` 为 grid 容器，店名 `nowrap` 不可断 → auto 列最小尺寸 = min-content = 店名全文宽 → 整列撑出卡片，行内 flex 修复够不着。修复：grid 链路三处 `min-width: 0`（`.comp-strip/.comp-list/.comp-row`）+ `.comp-name { flex: 1 1 0 }` + `.comp-price { flex-shrink: 0; nowrap }`。**Playwright 375px 视口实证**：旧 CSS 价差右缘 424 > 卡片右缘 359（完整复现用户截图、页面横向溢出）vs 新 CSS 店名截断、价差 343 全可见、无溢出。
- **③ 免费用户更换酒店死锁**：根因是入口死锁而非套餐限制——移除入口藏在「选择我的酒店」弹窗，但弹窗触发器 `:multi-hotel="claimedHotels.length > 1"` → 单店用户永远打不开弹窗 → 不能删不能加。修复：`multiHotel` 改为 `length > 0`（有店即可管理），单店按钮文案「管理酒店」、弹窗标题「我的酒店」；免费路径：管理酒店 → 删除 → 空态「添加我的酒店」→ 认领新店。「修改」酒店信息属产品设计（无编辑接口，更换=移除+重新认领）。
- **④ entitlements 无到期日语义统一（生产验证时发现的真 bug）**：`resolveActivePlan` 内联兜底（lean 对象）旧实现 `!exp → true`（无到期日付费档=永久有效），与 `User.isPlanActive()`（`planExpiry && planExpiry > now`，无到期日=过期）语义相反 → 同一用户 UI 显示已过期、告警链路按 free、权益链路按 pro 三处口径打架。修复：内联兜底与 model 语义对齐（无到期日=过期→free 结算）。生产影响面仅 1 个联调账号（dev-dedupe-test-*），无真实用户依赖旧语义。测试：planAlertGating 旧语义断言更新 + planAiQuota 补未来到期日并新增「无到期日=free」用例，全量 **735/735**。
- **生产验证矩阵（14:00 dailyReport 窗口 + 重启后实证）**：bttme（enterprise 有效）区级 digest 14:11 ✓ + 单店 AI 定价日报 14:30 ✓；xyhw（free）digest 14:40 ✓（纯数据不调 LLM、免费也推）但无单店日报 ✓ plan_disabled 短路生效；胡椒粉（enterprise 过期）采集正常但无日报 ✓；去重联调用户（pro 无到期日）重启前 pro 权益 → 重启后按 free 结算 ✓ 语义修复生效。

### B5 门店日报时序改造（2026-10-09 晚，用户拍板）——**已完成，已上生产（backend 57→58、aibot 17→18）**
- **需求**：门店日报从「14:00 后首次主采触发」改为「每日上午 8 点发送」，且发报前先采集一轮保障数据新鲜（业务定位：上午方便门店做昨天复盘和今天计划）；日报前采集不占用户「立即采集」日配额、不计入套餐采集间隔调度。
- **实现（确定性流水线）**：
  - `07:31` 日报前专项采集轮（scheduler.mjs）：全量活跃店强制刷新，10 分钟内刚采/刚入队的跳过（与 07:30 常规轮去重）；`triggerScrape(manual:false, source:'report-pre-scrape')` 不走 refresh 路径→不占立采配额；测试护栏/通道冷却/暂停窗口自动生效；lastScrapeMap 更新防 8 点常规轮重复入队。
  - `08:00` 日报正点轮：全量用户 generateUserDigest（免费档也推，纯数据）+ 逐店 generateDailyReport（套餐门控 aiDailyReportEnabled）；数据源 = 07:31 轮新数据；采集完成 fire 的链路被 before_8 门控拦住不提前发，8 点后仅作哨兵兑底。
  - 门控 14→8（aiDailyReportService 两处，skipped 标记 before_1400/before_14 → before_8）。
  - 文案 3 处：企微指令帮助「每天上午 8 点生成 AI 日报」、H5 通知设置页、前端 build 同步（index-MkVZErAS.js）。
- **测试**：门控断言 3 处更新（aiDailyDigest/planAiQuota/scrapeReport）；testDataIsolation 源码断言改为接受 isTestHotel 调用（与 pi-lens 删未使用导入解冲）；顺手修 const 缺失笔误。全量 **735/735**。
- **验证**：明早 07:31/08:00 自然窗口观察专项采集日志与企微收报时点。

### 端到端收尾
- 每步完成后跑定向回归 + smoke；B3 完成后跑全量。
- 生产发布：`pm2 restart hotelradar-backend` 前后健康检查；回滚 = 还原备份文件 + 重启。

---

## 11. 边界与红线（不碰的东西）

1. **采集压力零净增**：G2 间隔维持现值（60/30/20），免费版新增 5 次/日手动刷新属用户主动触发、量级可控。**唯一压力增量** = pro/chain 竞争圈 3→5/10：用户主动添加第 4/5 家竞对后，每店每次主采的竞对 job 覆盖家数增加。属 opt-in 增量；上线后观察 `scrapeQueue` 队列深度与 `empty_room_list` 率，必要时分批放量。
2. 不改调度频率、通道顺序、请求间隔、冷却策略、并发数；不削弱反爬。
3. 价格不动（A 阶段再议）。
4. 主工作区既有未提交内容保持未提交；**本设计文档同样不自动 commit**，由用户审阅后决定。
5. 每次改文件前备份；最小 diff；持续推进减少解释性停顿。
6. 生产重启属敏感操作：重启前征求用户确认 + 前后健康检查。

---

## 12. 后续（不在 B 阶段范围）

- **A 阶段（定价）**：`creditCostMonthly` 重定价、套餐对比营销页、免费→专业转化钩子数据埋点。
- `purge-test-data.mjs` 护栏同步（`hr-test-`/`dev-*`）与 `hr-test-001` 处置（另行拍板）。
- AI 日报端到端验证（等北京时间 14:00 后自然触发）。
