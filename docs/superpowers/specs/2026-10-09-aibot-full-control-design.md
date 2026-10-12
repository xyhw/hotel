# aibot 二期：企微机器人全功能操作设计

- 日期：2026-10-09
- 状态：**设计稿，待拍板 P0 范围后开工**
- 前置：B 阶段套餐重设计已全部上生产；日报 8 点流水线已上生产

## 1. 目标

让门店用户**不打开 H5 也能完成核心操作**：当前企微机器人只有查询类指令（15 条），操作类（采集/酒店增删/套餐查询/竞对管理）全部缺失，用户在企微里看到数据后仍要切 App 才能操作。本设计补齐操作面，按 P0→P1→P2 分批实施。

## 2. 现状盘点（2026-10-09 生产实况）

### 2.1 企微已有能力

| 类别 | 内容 |
|---|---|
| 群指令（9 查询） | 概览/价格/未来/库存/竞对/告警/AI建议/我的酒店/全部门店 |
| 群指令（6 设置） | 绑定/解绑/本群酒店/切换门店/播报每次/播报每日 |
| 单聊 | 配对口令绑定后，查询类指令可用 + 序号下钻（singleSession 30min TTL） |
| 自动推送（4 类） | 价格告警、采集播报（every/daily）、AI 日报（8:00 流水线）、区级 digest |
| 架构 | daemon 独立进程（PM2 `hotelradar-aibot`）直连 Mongo；backend 绝不自建长连接 |

### 2.2 关键架构事实（调研实证）

1. **daemon 写操作有先例**：`setUserNotifyMode` 直调 `User.findByIdAndUpdate`——操作类指令沿同模式扩展 deps，**不需要 HTTP 回调 backend**。
2. **入队即生产**：daemon 调 `triggerScrape` 只写 ScrapeJob 集合，采集 worker 在 backend 进程消费（与 07:31 专项采集轮同模式）→ daemon 可安全触发采集。
3. **配额计数是路由侧行为**：`scrape.trigger` OperationLog 由 monitor.mjs 的 opLog 中间件写（L172），配额查询 `countDocuments({action:'scrape.trigger', result:'success', createdAt>=今日})`（L191）——daemon 直调不走路由，**须自己判配额+写同口径日志**。
4. **DELETE /monitor/:hotelId 无级联清理**（直接 `findOneAndDelete`，历史记录靠各自 TTL/惰性清理兜底）→ daemon 复刻同款 model 操作即可。
5. **竞对 PUT 有四道门**（hotels.mjs L218-264）：冷却（free 7 天，写入 `competitorNextAdjustAt`）→ `competitorLimit`（free 3/pro 5/ent 10，先算有效行数）→ 跨品牌（free 拦新增、存量 grandfather 保用）→ `normalizeCompetitorRows`。**约 40 行门控逻辑，企微侧复刻必须抽共享函数**，否则两处口径漂移。
6. **catalog 双向对齐护栏**（aibotCatalog.test.mjs）：`implemented:true` 必须有 router case，router case 必须登记 catalog——新指令漏登记/漏实现测试直接红。
7. **说明书手写**：RobotNotice.vue（1125 行）指令提示是散落的手写文案；`serializeCatalog()` 存在但无人消费——新指令须同步改说明书文案（说明书自动拉取 catalog 留作可选优化）。
8. **测试基建成熟**：17 个 aibot 测试文件全是 DI 注入模式（deps stub、零网络），新指令测试沿同模式。

### 2.3 覆盖矩阵（H5 功能 × 企微）

| H5 功能 | API | 企微现状 | 批次 |
|---|---|---|---|
| 价格/未来/库存/竞对比价/告警查看/AI建议/概览 | — | ✅ 已有 | — |
| 全部门店+序号下钻（单聊） | — | ✅ 已有 | — |
| 播报频率/告警通知方式/门店切换 | — | ✅ 已有 | — |
| **立即采集** | POST /monitor/refresh | ❌ | **P0** |
| **搜索+添加酒店** | GET /hotels/search + POST /monitor | ❌ | **P0** |
| **移除酒店** | DELETE /monitor/:hotelId | ❌ | **P0** |
| **我的套餐/配额** | entitlements | ❌ | **P0** |
| **竞对圈增删** | PUT /monitor/:hotelId/competitors | ❌ | **P0** |
| 告警已读/忽略/备注 | PATCH /alerts/* | ❌ | P1 |
| 告警规则启停/阈值 | PATCH /alerts/rules | ❌ | P1（建议仍走 H5，企微只做启停） |
| 历史回顾（昨天/上周） | GET /monitor/history | ❌ | P1 |
| 套餐升级购买 | POST /credits/purchase-plan | ❌（企微无支付） | P2（回链接+对比摘要） |
| admin 后台 | — | ❌ 不适用 | **不做**（安全边界：admin 权限不进群聊） |
| 登录/配对管理 | — | 已有（配对口令） | — |

## 3. P0 指令设计（6 条）

### 3.1 我的套餐 `my_plan`（纯读，最低风险，先做验证基建）

- 别名：`我的套餐`/`套餐`/`配额`/`额度`
- 群聊+单聊均可；群聊需触发人已完成单聊配对（identity），否则回配对引导。
- 内容：档位名、到期日（free 显示「免费版」）、酒店 X/hotelLimit、立采今日剩余 X/limit（`scrape.trigger` 当日计数）、AI 建议剩余 X/limit、竞对 X/limit + 冷却状态（free：「每店每 7 天可改 1 次，下次可改时间」）。
- 尾部提示：「升级专业版可解锁更多」+ P2 上线后带 H5 链接。
- deps：`getUserEntitlements`、`OperationLog` 计数查询。

### 3.2 立即采集 `scrape_now`

- 别名：`采集`/`立即采集`/`马上采集`/`刷新数据`
- 群聊 = 当前绑定店；单聊 = 会话上下文店（无上下文则名下第一家）。
- **占立采配额**（与 H5 完全同口径：`instantScrapeDailyLimit`，free 5/日；用户主动行为必须计数防滥用）。
- 流程：查 entitlements → `countDocuments` 当日已用 → 超限回 429 同款文案（free→「升级专业版」/其他→「升级连锁版」）→ 未超调 `triggerScrape(user, [hotel], { manual: true })` → **写 `scrape.trigger` success 日志**（对齐路由口径）→ 回执「已开始采集，今日还剩 X/Y 次，结果 1-3 分钟后可查」。
- 防呆：同一店 60 秒内重复触发直接回「刚刚已触发过」。测试酒店护栏由 `triggerScrape` 内部兜底。

### 3.3 添加酒店 `hotel_add`

- 别名：`添加酒店`/`加酒店`/`认领酒店`/`添加门店`
- 多轮：①发指令（可带关键词 `添加酒店 全季 平顶山`）→ ②调 `searchHotels` 返回 top5（序号+店名+城市）→ ③回序号 → ④`hotelLimit` 门（超限回升级引导）→ ⑤查重（已在监控中）→ ⑥创建 MonitorList + 触发首次采集 → ⑦回执「已添加，首次采集进行中」。
- 群聊：添加到**触发人**（identity.userId）名下，回执明示「已添加到你的账号，App 内可管理」。
- 测试形态 hotelId 拦截（复用 `isTestHotel`/TEST_HOTEL_ID_PATTERN）。

### 3.4 移除酒店 `hotel_remove`

- 别名：`移除酒店`/`删除酒店`/`不要这家了`
- 多轮+**二次确认**：①发指令 → 列名下酒店序号 → ②回序号 → ③展示店名回「确认移除？回复 确认/取消」→ ④`确认` 执行 / 任何其他回复取消。
- 权限：单聊=本人名下；群聊=仅当 `identity.userId === 群绑定店 owner` 时可移除该绑定店（否则回「仅店主人可操作」）。
- 执行：`MonitorList.findOneAndDelete` + opLog `monitor.remove`（action 对齐路由侧）。
- 若该店正在群绑定中，提示「该店已从你的账号移除；群内仍可通过其他店查询」——群绑定不自动清理（与 H5 删除行为一致，历史绑定靠群主解绑）。

### 3.5 竞对添加 `competitor_add` / 3.6 竞对移除 `competitor_remove`

- 别名：`添加竞对`/`加竞对`；`移除竞对`/`删竞对`
- 前置：扩展现有 `competitor` 查询指令输出序号（现状只列名称价格）——序号下钻基础设施复用 singleSession。
- 添加：多轮搜索+序号选择（同 3.3）→ **四道门共享校验**（见 §5.2）→ 通过后写入 → 回执带剩余名额与冷却提示。
- 移除：列当前竞对序号 → 序号 → 二次确认 → 写入剩余集。
- 冷却提示：free 档任一变更后 7 天内再变 → 回「竞争圈每店每 7 天仅可调整 1 次，X 天后可再修改」（对齐 hotels.mjs 429 文案）。

## 4. P1 / P2 概要

- **P1 告警处理**：`告警` 查询加序号下钻 → `忽略 2` / `标记 2`（PATCH /alerts/:id/ignore、status 语义）；告警规则**启停**进企微（`停用告警`/`启用告警`），阈值编辑仍引导 H5（复杂表单不适合会话）。
- **P1 历史回顾**：`昨天`/`昨天价格`/`上周` → history 聚合简版渲染（昨日最低/均价 vs 今日变化）。
- **P2 升级链接**：`升级` → 回档位对比摘要 + H5 购买页链接（企微不做支付）。
- **不做**：admin 任何操作（安全边界：管理权限绝不进群聊）；认证/登录类；大段复杂表单（阈值/通道管理引导 H5）。

## 5. 交互与实现要点

### 5.1 会话状态机扩展

现有 `singleSession`（botId:wecomUserid → {rows, ts}，30min TTL）扩展两字段：

```
{ rows, ts, pendingAction: { type: 'hotel_remove', hotelId, ts } }
```

- 任何新指令/新消息覆盖 pendingAction（防悬挂）；30min TTL 同 session 一起过期。
- 群聊操作用群维度 key（botId:chatid）存同结构（群内多轮列表+确认）。
- `确认`/`取消` 仅在有 pendingAction 时被消费，否则按普通文本走意图解析。

### 5.2 竞对门控抽共享（唯一动 backend 的一处）

hotels.mjs PUT 路由里的四道门逻辑抽成 `src/services/competitorGuard.mjs`：

```js
validateCompetitorChange({ entitlements, item, incomingRows, now }) → { ok } | { error, code }
```

路由与 daemon deps 都调它（路由行为不变，测试全绿即无回归）。冷却写入也走同一函数返回值。

### 5.3 deps 新增清单（daemon getDeps）

```
getUserEntitlements        — 套餐结算（与 H5 同源）
countTodayScrapes          — scrape.trigger 当日 success 计数
logOperation               — OperationLog.create（action 对齐路由侧命名）
searchHotels               — 搜索（现 backend service，动态 import）
addMonitor / removeMonitor — MonitorList 写操作
triggerScrapeNow           — triggerScrape 包装（manual:true）+ scrape.trigger 日志
updateCompetitors          — competitorGuard + 写入
getMyPlan                  — my_plan 数据聚合
```

### 5.4 审计与限频

- 全部写操作写 OperationLog（action 用路由同款名：`scrape.trigger`/`monitor.add`/`monitor.remove`/`monitor.competitors`，detail 带 `channel: 'aibot'`）——admin 运营审计可见操作来自企微。
- 单人同类型操作 60 秒限频（回「操作太快，稍后再试」）。
- pendingAction 一次一个，新操作覆盖旧的。

### 5.5 三处文案同步（每条新指令上线时）

1. catalog.mjs 登记（帮助文本 + 别名）——aibotCatalog 双向对齐测试强制
2. RobotNotice.vue 说明书手写文案补条目
3. daemon 进群欢迎语/帮助回复（helpText 来自 catalog，自动）——实际只需改 1+2

## 6. 测试计划

- 每条指令：catalog 登记 + router case + daemon deps stub 测试（DI 零网络模式）
- 重点用例：立采配额边界（第 5 次成功/第 6 次 429+引导文案）、hotelLimit 超限、竞对四道门（冷却剩余天数文案/限额/跨品牌存量保用）、二次确认流（确认执行/取消/过期）、群内无 identity 触发操作类指令回配对引导、群内非 owner 移除被拒、测试酒店拦截
- 全量回归：以当次全绿为准（基线随并行工作漂移，当前 735+）

## 7. 部署

**全部改动在 `src/aibot/` + `src/services/competitorGuard.mjs` + 测试**。catalog/router/daemon 都是 aibot 进程加载 → **只需重启 hotelradar-aibot**（当前 restarts 18）；backend 不重启（competitorGuard 是纯重构，路由行为不变，测试全绿即可）。这是本设计最大的部署优势。

## 8. 实施顺序（P0 内部）

| 步骤 | 内容 | 风险 |
|---|---|---|
| 1 | `my_plan`（纯读） | 低——先验证操作类基建与 entitlements 通路 |
| 2 | `scrape_now`（单操作+配额防呆） | 中——配额口径必须与 H5 严格一致 |
| 3 | `hotel_add` / `hotel_remove`（多轮会话+二次确认） | 中——pendingAction 状态机 |
| 4 | `competitor_add/remove` + competitorGuard 抽取 + competitor 查询加序号 | 中高——四道门共享，唯一动 backend 逻辑的步骤 |

每步：实现→测试→RobotNotice 文案→全绿；四步完成后**一次重启 aibot 部署**（避免多次长连接抖动），重启前跑全量回归。

## 9. 待拍板项（用户）

1. **P0 范围确认**：六条（套餐/采集/添加/移除/竞对加/竞对删）全做，还是先做其中几条？
2. **群内「采集」配额记账**：记触发人头上（当前设计）——群成员帮店里触发会耗自己的额度，是否接受？
3. **移除酒店群绑定残留**：移除后群绑定不自动清理（与 H5 一致），群主手动解绑——接受否？
4. P1/P2 优先级是否按上述排序。
