# 智能机器人交互重构方案（一群多店 + 语义化交互 + 排版）

> 状态:待批。范围:C 一群多店、语义化指令体系、回复排版、能力说明书。

## 一、背景与结论

用户提问「一个群可以绑定多个门店吗」的核查结论:

| 线 | 现状 | 结论 |
|---|---|---|
| 通知线(企微群 Webhook) | `webhookKey` 无唯一约束 | **已支持**多店共用一个群(把同一 Webhook 贴到各家店「配置通知」) |
| 交互线(智能机器人) | `chatid` 部分唯一索引(`status: 'active'`) | **不支持**，一群只能绑定一家店 |

交互线的现有失败体验有缺陷:同群绑第二家店时，`activateBinding` 抛 `E11000 duplicate key: chatid_1`，被兜底 catch 吞成「指令执行出现错误，请稍后再试。」——用户无法理解原因。

**本次重构**:放开「群 → 多店」，同时把交互层从「关键词硬匹配」升级为「语义意图 + 槽位」，并统一回复排版。

反向约束保持不变(**店 → 群 严格 1:1**):
- `{ userId, hotelId } unique` 索引保留
- `POST /api/aibot/bindings` 已对重复酒店返回 `409 该酒店已配置通知群，请先解绑后再绑定`
- 因此「一店一群、一群多店」是最终形态，不会出现一家店散落在多个群

---

## 二、C:一群多店

### 2.1 数据模型

`backend/src/models/AibotBinding.mjs`

| 变更 | 内容 |
|---|---|
| 删除 | `bindingSchema.index({ chatid: 1 }, { unique: true, partialFilterExpression: { status: 'active' } })` |
| 新增 | `bindingSchema.index({ chatid: 1, status: 1 })`（普通索引，供群内取全部 active） |
| 新增字段 | `chatSelectedAt: Date`（本群「当前门店」判定依据，同 chatid 下取最大者） |
| 保留 | `{ userId: 1, hotelId: 1 } unique`（一店一群）、`botId` 全局唯一（机器人侧不变） |

**当前门店解析规则**（`resolveCurrentBinding`）:
`chatid` 下所有 `status: 'active'` 的绑定 → 按 `chatSelectedAt` 降序 → 取第一；缺失则回退 `activatedAt`，再回退 `_id`。

**索引迁移**:`syncIndexes.mjs` 已挂 AibotBinding。`syncIndexes` 会自动 drop 旧的 `chatid_1` 唯一索引并创建新索引。生产库当前 active 绑定仅 1 条，无冲突风险。

### 2.2 激活语义变更

`daemon.mjs` `activateBinding`:
- 追加 `$set: { chatSelectedAt: new Date() }`
- 同群已有多店时**不再报错**，新绑定的店自动成为「当前门店」

`commandRouter.mjs` 绑定成功文案:
```
✅ 已绑定「乙店」

本群现有 2 家门店，当前查询「乙店」。
• 切换门店：@机器人 切换 1
• 查看列表：@机器人 本群酒店
```

### 2.3 新增指令

| 意图 | 说法示例 | 行为 |
|---|---|---|
| `chat_hotels` | 本群酒店 / 本群门店 / 群内酒店 | 列出本群已绑定门店（序号 + 当前标记） |
| `switch` | 切换 2 / 选 2 / 看 2 / 换成 2 | 把第 2 家设为本群「当前门店」 |

### 2.4 查询指令的门店作用域

- 无序号参数 → 当前门店
- 带序号参数（如 `价格 2`）→ 一次性查询第 2 家，**不改变**当前门店
- 所有查询回复头部固定带门店名，避免多店混淆

---

## 三、语义化交互层

### 3.1 分层设计

```
群消息 → extractMentionText(剥离 @)
       → parseIntent  (规则优先:同义词表 + 槽位抽取)
       → [未命中] semanticFallback (LLM 意图归类,可关)
       → 白名单意图 + 槽位
       → 确定性业务处理(deps 查询)
       → replyFormat 统一排版
```

**关键原则:LLM 只做「意图归类 + 槽位抽取」，绝不直接生成业务数据答案。**
所有价格、库存、告警数字均来自数据库确定性查询，杜绝幻觉。

### 3.2 规则层（`commandRouter.mjs` 升级）

- 同义词表从 7 条扩到覆盖全量意图，每意图 4–8 个别名
- 槽位抽取:
  - `index`: 门店序号（独立数字 token，1–9）
  - `days`: 未来天数（`未来3天`/`未来7天`，默认 7，上限 7）
  - `period`: `今天` / `明天` / `昨天`（当前仅价格支持今天）
- 未知输入 → `intent: 'unknown'`（不再直接回落 help，由语义层决定）

### 3.3 语义兜底层（新增 `src/aibot/semantic.mjs`）

| 项 | 设计 |
|---|---|
| 开关 | `SystemConfig('aibot.semantic')` → `{ enabled, timeoutMs, minConfidence }`，默认 **enabled: true, timeoutMs: 3000, minConfidence: 0.6** |
| 连接 | 复用 `aiAdvice.config` 的 provider/baseUrl/apiKey/model（openai-compatible） |
| 输入 | 用户原话 + 意图白名单 + 当前群已绑门店清单（帮助消歧「乙店」这类说法） |
| 输出 | 严格 JSON `{ intent, slots: { index, days, hotelHint }, confidence }` |
| 校验 | intent 必须在白名单；confidence < minConfidence → help |
| 容错 | 超时/报错/解析失败/未配置 → 静默回落 help，**绝不影响主链路** |
| 触发条件 | 仅当规则层 `unknown` 且消息长度 ≤ 60 字（防超长文本浪费） |

### 3.4 完整能力目录（单一事实来源）

新增 `src/aibot/catalog.mjs`，导出指令/意图/说明的结构化定义；群内 `帮助` 文案与 H5 说明书**均由它渲染**，杜绝两处漂移。

**查询类**（需群已绑定）

| 意图 | 中文说法 | 数据源 | 状态 |
|---|---|---|---|
| `overview` | 概览、日报、今日概况、什么情况 | 最新抓取 + 今日告警聚合 | 新增 |
| `price` | 价格、房价、多少钱、最低价、今日价格 | `ScrapeRecord.rooms/minPrice` | 升级排版 |
| `future` | 未来、明天、未来7天、趋势、走势 | `ScrapeRecord.futurePrices`（生产 4011 条有数据） | 新增 |
| `stock` | 库存、房态、剩余、还有房吗、售罄 | `ScrapeRecord.rooms.stock/status` | 新增 |
| `competitor` | 竞对、比价、竞争对手、周边 | `ScrapeRecord.nearby` | 升级排版 |
| `alerts` | 告警、预警、报警、最新告警 | `Alert` | 升级排版 |
| `advice` | 建议、AI建议、怎么调价、要不要涨 | `ScrapeRecord.pointAdvice`（生产 3602 条有数据） | 新增 |

**设置类**（任意群可用）

| 意图 | 说法 | 说明 |
|---|---|---|
| `bind` | 绑定 `<口令>`、关联、直接甩口令 | 保留现有强容错 |
| `unbind` | 解绑、解除绑定 | 需二次确认（新增，防误触） |
| `chat_hotels` | 本群酒店、本群门店 | C 新增 |
| `switch` | 切换 `<序号>`、选、看 | C 新增 |
| `help` | 帮助、指令、菜单、怎么用、你能干什么 | 分类排版菜单 |

**二期候选**（本次不做，仅登记）
- 群内告警处置（`处置 3` → 标记 resolved/ignored）:需权限模型（群成员 ≠ 账号）
- 群内改告警规则:风险高
- 自然语言自由问答:幻觉风险，需先做 SLA 与兜底

---

## 四、回复排版

### 4.1 新增 `src/aibot/replyFormat.mjs`

- `card({ icon, title, subtitle, sections, footer })` — 统一卡片骨架
- `kvRows(rows)` — 键值对齐（含 CJK 双宽字符宽度计算）
- `divider()`、`bullet()`、`money()`
- 统一页脚提示位（如「💡 回复「帮助」查看全部指令」）

### 4.2 排版规范

- 标题行:`<图标> <主题> · <门店名>`（门店名必带）
- 分隔线:`────────`（不依赖 markdown，企微渲染稳定）
- 数字统一:金额 `¥352`，百分比 `+12.5%`，缺失 `—`
- 状态图标:🔴高 / 🟡中 / 🟢低 / ⚠️紧张 / ✅正常
- 单条回复不超过 15 行（超长截断 + 「详情见 App」）
- Markdown 保守使用（仅 `**加粗**`），避免企微渲染不一致

### 4.3 样例

```
📊 价格总览 · 全季郑州高新区科学大道店
────────────────────
今日最低   ¥352   ⚠️ 偏少
房型 5 个 · 紧张 1 · 数据 12 分钟前

🏷️ 房型明细
  大床房        ¥352   偏少(4)
  双床房        ¥388   充足
  ...

💡 回复「库存」看房态 · 「竞对」看比价
```

---

## 五、说明书交付

| 位置 | 内容 |
|---|---|
| 群内 `帮助` | 分类菜单（查询 / 设置 / 说明），由 catalog 渲染 |
| H5 `/robot-notice` | 新增「🤖 机器人能做什么」说明区（折叠卡），同样由 catalog 渲染 |
| `docs/aibot-commands.md` | 完整指令手册（开发者/客服查阅） |

数据来源统一:后端新增 `GET /api/aibot/commands`（需登录），返回 catalog 结构；H5 拉取渲染。

---

## 六、修改清单

### 后端

| 文件 | 变更 |
|---|---|
| `src/models/AibotBinding.mjs` | 删 chatid 唯一索引 → 普通索引；新增 `chatSelectedAt` |
| `src/aibot/daemon.mjs` | `activateBinding` 写入 `chatSelectedAt`；`findActiveByChatid` → `listActiveByChatid`；新增 `getBindingIndex` 等 deps |
| `src/aibot/commandRouter.mjs` | 意图/槽位重构；新增 overview/future/stock/advice/chat_hotels/switch；解绑二次确认；去 E11000 兜底文案 |
| `src/aibot/replyFormat.mjs` | **新增** 排版工具 |
| `src/aibot/catalog.mjs` | **新增** 能力目录（单一事实来源） |
| `src/aibot/semantic.mjs` | **新增** LLM 意图兜底 |
| `src/routes/aibot.mjs` | 新增 `GET /commands`；bindings 列表返回本群门店数 |
| `src/config/syncIndexes.mjs` | 确认 AibotBinding 索引同步（已在 MODELS） |

### 前端 H5

| 文件 | 变更 |
|---|---|
| `src/pages/RobotNotice.vue` | 新增「机器人能做什么」说明区；多店共用群提示 |
| `src/services/aibot.ts` | 新增 `fetchAibotCommands()` |

### 测试

| 文件 | 覆盖 |
|---|---|
| `backend/test/aibotCommandRouter.test.mjs` | 意图矩阵、槽位、多店作用域、解绑确认、E11000 不再吞 |
| `backend/test/aibotMultiHotel.test.mjs` | **新增** 一群多店激活、当前门店解析、切换 |
| `backend/test/aibotBindingModel.test.mjs` | 索引断言改为普通索引 + chatSelectedAt |
| `backend/test/aibotSemantic.test.mjs` | **新增** LLM 桩:命中/低置信/超时/未配置 |
| `backend/test/aibotCatalog.test.mjs` | **新增** catalog 与路由意图一致性（防漂移） |
| `frontend-h5/tests/aibotProfileNotification.test.mjs` | 说明区渲染断言 |

### 文档

- `docs/aibot-commands.md`（新增）
- 本 spec

---

## 七、批次划分

| 批次 | 内容 | 依赖 |
|---|---|---|
| **1** | 排版基座 `replyFormat.mjs` + 现有 6 指令排版升级 + `帮助` 菜单重排 | 无 |
| **2** | 语义层:同义词扩充、槽位抽取、`unknown` 分流 | 批次 1 |
| **3** | 新数据指令:`概览` / `未来` / `库存` / `建议` | 批次 1 |
| **4** | C 一群多店:模型索引 + 激活语义 + `本群酒店` / `切换` + 作用域 | 批次 1 |
| **5** | 语义兜底 `semantic.mjs`（LLM 意图归类 + 开关 + 容错） | 批次 2 |
| **6** | 说明书:catalog + `GET /commands` + H5 说明区 + `docs/aibot-commands.md` | 批次 3/4 |
| **7** | B 通知线多店共用群提示文案 | 无（可并入批次 6） |

每批次独立提交，测试全绿后再进下一批。

---

## 八、待确认决策点

1. **语义兜底策略**:规则优先 + LLM 兜底（推荐）/ 纯 LLM / 纯规则？
2. **LLM 兜底开关默认值**:默认开启（体验好，有 token 成本）还是默认关闭（管理员手动开）？
3. **解绑是否需二次确认**:群内 `解绑` → 直接解绑，还是回「确认解绑请回复 `确认`」？
4. **二期是否登记告警处置指令**（群内标记已处理）？
5. **`概览`/`日报` 是否含竞对摘要**（会变长，可能超 15 行）？

---

## 九、验证方式

- 后端单测 `node --test test/*.test.mjs`（专属测试库 `hotelradar_test_aibot_*`）
- 前端单测 `node --test tests/*.test.mjs`
- 索引迁移前 dump `db.aibotbindings.getIndexes()`，迁移后复核
- 真机闭环:群内逐条验证 6+8 条指令的排版渲染（企微 markdown 实际渲染效果）
- E2E 脚本扩展:多店群内切换 + 查询作用域

---

## 十、Admin 后台「机器人管理」（补充设计）

### 10.1 现状缺口（已核查）

| 位置 | 现状 |
|---|---|
| `shared/adminSurfaceCatalog.mjs` | **无** aibot 条目 |
| `backend/src/routes/admin/` | **无** aibot 路由 |
| `admin/src/views/` | **无** 机器人页面（15 个页面零命中） |

机器人管理目前**只在 H5 `/robot-notice`**（用户自助视角）。管理员无法:
- 看到组织内全部机器人及其连接健康（被踢/凭证失效只有 `lastError` 字段，无入口可视化）
- 处理离职账号遗留的绑定 / 失效群
- 配置语义兜底的 LLM 与置信度
- 知道机器人到底支持哪些指令（运营/客服盲区）

### 10.2 新增 admin 页面「机器人管理」

**挂载**:`adminSurfaceCatalog` 新增 capability `aibot`，`web.enabled: true`，`h5.enabled: false`（运维属性，不放手机端）。

**权限点**:新增 `admin.aibot.manage`（定义同步加进 `auth.mjs` 与 `access.mjs` 的 `PERMISSION_OPTIONS` + `PERMISSION_DEFAULTS.admin`）。

**布局**:四个 Tab。

#### Tab 1 — 机器人实例（AibotBot 全局视图）

| 列 | 说明 |
|---|---|
| 归属账号 | `userId` → 用户名/手机号 |
| 备注名 | `label` |
| BotID | 脱敏显示（尾 6 位），可点开临时查看 |
| 共享 | `shared` 标记 |
| 状态 | `active` / `invalid` |
| 连接健康 | **三态灯**:🟢 正常 / 🟡 有错误 / 🔴 从未连接（依据 `lastConnectedAt` + `lastError` + daemon 心跳） |
| 最近连接 | `lastConnectedAt` 相对时间 |
| 最近错误 | `lastError`（tooltip 展开） |

**操作**:
- 设为/取消组织共享（仅超管，复用 H5 已有约束：`shared: true` 仅超管可设）
- 启用/停用（`status` 切换）——停用即断连，用于隔离问题凭证
- 删除（复用路由已有的全局 `countDocuments({ botRef })` 保护:有绑定则 409/403 并提示先解绑）

#### Tab 2 — 群绑定（AibotBinding 全局视图）

| 列 | 说明 |
|---|---|
| 账号 | 建监控的账号 |
| 门店 | `hotelName` |
| 群 chatid | 脱敏（尾 8 位） |
| 状态 | `pending` / `active`（多店群显示同 chatid 聚合数） |
| 当前门店 | 该 chatid 下 `chatSelectedAt` 最大者，打「当前」标 |
| 通知 webhook | 已配置 / 未配置 |
| 最后消息 | `lastMsgAt` 相对时间 |

**操作**:强制解绑（清 chatid + 回 pending）——处理误绑、离职账号遗留。
**统计头**:机器人总数 / active 群数 / 待绑定数 / 有 webhook 数。

#### Tab 3 — 语义与指令配置

**新增 SystemConfig `aibot.semantic`**:

```json
{
  "enabled": true,
  "llmSource": "inherit",
  "baseUrl": "",
  "apiKey": "",
  "model": "",
  "timeoutMs": 3000,
  "minConfidence": 0.6
}
```

| 字段 | 说明 |
|---|---|
| `enabled` | 语义兜底总开关 |
| `llmSource` | `inherit`=复用 `aiAdvice.config`（默认）/ `custom`=独立配置 |
| `baseUrl`/`apiKey`/`model` | 仅 `custom` 生效。**用途:意图分类不需要强模型**，可挂更便宜的模型降本 |
| `timeoutMs` | 超时，超时静默回落 help |
| `minConfidence` | 低于阈值 → help |

**指令目录（只读）**:直接渲染 `catalog.mjs` 的全量意图表（意图 key / 中文说法 / 说明 / 数据源 / 是否启用）。让管理员一眼看到机器人能力边界。

**意图调试器（关键运营工具）**:输入框输入一句话（如「今天贵不贵」）→ 显示:
1. 规则层解析结果（命中同义词 / 未命中）
2. 语义层结果（intent / slots / confidence / 耗时）
3. 最终意图 + 是否回落 help

**默认关闭写入，只做解析预览**——避免管理员误触发真实业务查询。

#### Tab 4 — 运行观测

| 项 | 来源 |
|---|---|
| daemon 存活 | **新增心跳** `SystemConfig('aibot.daemonHeartbeat')`，daemon 每 30s 写入；admin 读时间戳，>90s 判离线 |
| 已连机器人数 | 心跳同时写 `connectedCount`（`syncBots` 已返回 `{ connected }`） |
| 同步周期 | 常量 `BOT_SYNC_INTERVAL_MS`（15s） |
| 指令调用分布 | **二期**（需 daemon 侧埋点计数，本期不做） |

**心跳为何必需**:`hotelradar-aibot` 是独立 PM2 进程，admin 后端读不到它的内存状态。心跳是跨进程可见性的最小成本方案，daemon 挂掉时后台能立刻报警。

### 10.3 后端路由

新增 `backend/src/routes/admin/aibot.mjs`（挂进 `admin.mjs`，前缀 `/api/admin/aibot`）:

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/bots` | `admin.aibot.manage` | 机器人列表（含健康推导） |
| PATCH | `/bots/:id` | 同上 | 改 `shared`（超管）/`status`/`label` |
| DELETE | `/bots/:id` | 同上 | 删除（带绑定保护） |
| GET | `/bindings` | 同上 | 绑定列表（按 chatid 聚合多店） |
| DELETE | `/bindings/:id` | 同上 | 强制解绑 |
| GET | `/semantic` | 同上 | 读语义配置（apiKey 脱敏为 `apiKeySet`） |
| PUT | `/semantic` | 同上 | 存语义配置（apiKey 留空=不更新） |
| GET | `/catalog` | 同上 | 指令目录 |
| POST | `/semantic/preview` | 同上 | 意图解析预览（**只解析，不执行**） |
| GET | `/status` | 同上 | daemon 心跳 + 连接数 |

### 10.4 修改清单补充

**后端**

| 文件 | 变更 |
|---|---|
| `src/services/aibotSemanticConfig.mjs` | **新增** `get/saveAibotSemanticConfig` + `toAdminDto`（apiKey 脱敏，仿 `mailConfig.mjs`） |
| `src/routes/admin/aibot.mjs` | **新增** 上表 10 个端点 |
| `src/routes/admin.mjs` | 挂载 `createAdminAibotRouter()` |
| `src/middleware/auth.mjs` | `ROLE_PERMISSION_DEFAULTS.admin` 加 `admin.aibot.manage` |
| `src/routes/admin/access.mjs` | `PERMISSION_OPTIONS` 加 `admin.aibot.manage` / `PERMISSION_DEFAULTS.admin` 同步 |
| `src/aibot/daemon.mjs` | `start()` 定时写心跳；`stop()` 清心跳 |
| `src/aibot/semantic.mjs` | 读 `aibot.semantic`，支持 `custom` LLM 覆盖；导出 `previewIntent()` 供调试器 |

**前端 admin**

| 文件 | 变更 |
|---|---|
| `src/views/AibotSettings.vue` | **新增** 四 Tab 页面 |
| `src/navigation/modules.js` | `componentLoaders` 加 `aibot` |
| `src/api/admin.js` | 加 aibot 接口封装 |

**共享**

| 文件 | 变更 |
|---|---|
| `shared/adminSurfaceCatalog.mjs` | 新增 `aibot` capability（web 启用 / h5 禁用） |

**测试**

| 文件 | 覆盖 |
|---|---|
| `backend/test/adminAibotRoutes.test.mjs` | **新增** 权限校验、脱敏、共享开关、删除保护、预览端点 |
| `backend/test/aibotSemanticConfig.test.mjs` | **新增** 默认值、custom 覆盖、脱敏 |
| `admin/` 侧 | 若已有 admin 前端测试则补；否则以真机验证为主 |

### 10.5 批次归属

| 批次 | 内容 |
|---|---|
| **3.5**（插入，依赖批次 3） | 语义配置服务 `aibotSemanticConfig.mjs` + admin 路由 + 权限点 |
| **6**（扩展） | catalog 目录 + 意图调试器 Tab |
| **8**（新增，收尾） | daemon 心跳 + Tab 4 观测 + 真机验证 |

### 10.6 待确认决策点（补充）

6. **Admin 机器人管理页是否本轮做？** 建议**做**——否则语义配置无处可调（批次 5 的开关会变成硬编码），运营也看不到机器人能力。是否同意？
7. **语义兜底 LLM**:默认 `inherit`（复用 AI 建议配置）还是要求管理员显式 `custom`？建议 **inherit 默认**，custom 作为降本选项。
8. **机器人管理是否上 H5**?建议**只上 web 后台**（手机端误操作风险高，且 daemon 观测属运维场景）。
9. **强制解绑权限**:`admin` 即可，还是仅 `super_admin`？建议 **admin 可解绑绑定，仅 super_admin 可动机器人（共享/删除）**——绑定是业务操作，机器人是组织资产。
