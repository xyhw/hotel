# 智能机器人单聊（人视角交互）设计方案

> 状态：待批。范围：机器人**单聊**（个人私聊）能力 —— 身份配对、单聊指令集、冷启动引导、H5 配对入口。
> 前置结论依据：`node_modules/@wecom/aibot-node-sdk/dist/index.d.ts:155-162`（`chattype: 'single' | 'group'`，`chatid` 仅群聊返回）、`backend/src/aibot/commandRouter.mjs:453`（当前单聊被静默丢弃）。

---

## 一、背景与问题

用户在企微里可以与自建应用的机器人「酒店助手」直接对话，但**机器人一个字都不回**。

### 根因（已定位，证据链完整）

`backend/src/aibot/commandRouter.mjs:453` 第一行守卫：

```js
if (!body || body.chattype !== 'group') return HANDLER_NO_REPLY;
```

单聊消息 `chattype === 'single'`，直接被判 `NO_REPLY`（静默丢弃，连错误都不回）。

补充事实：`backend/src/aibot/daemon.mjs:261-314` `onFrame` **不区分 chattype**，所有帧都送入 `handleAibotCommand` —— 即单聊消息**已经能到达守护进程**，纯粹是路由层拦掉了。这说明企微侧单聊权限已开、长连接正常。

### 定位（用户确认的架构方向）

| 会话形态 | 视角 | 数据身份来源 | 推荐用法 |
|---|---|---|---|
| **群聊** | 门店视角 | `chatid` → `AibotBinding`（已有） | **一店一群**（推荐，最干净） |
| **单聊** | 人视角 | `from.userid` → 系统账号（❌ 当前无此链路） | 一个人看自己全部门店 |

「群聊=门店视角、单聊=个人视角」语义天然区分，互不干扰。

---

## 二、核心结论：需要「身份配对」

单聊时机器人只拿到 `from.userid`（企微内部 userid），**系统中没有任何「企微成员身份」概念**：

- `backend/src/models/User.mjs:2-20`：身份字段只有 `openid`/`wechatOpenId`/`wechatUnionId`（**微信**，非企微）与 `username`/`email`/`passwordHash`（账号密码）。
- `backend/src/routes/auth.mjs:202-206`：登录入口 `/register`、`/login`、`/wx-login`、`/wechat/h5-authorize-url` 均已下线（`oauthEnabled: false`）。

因此必须先补一个**用户自助配对动作**（用户已选定方案 **A：单聊内一次性配对**，冷启动形态选定 **A2：先给价值再引导**）。

---

## 三、数据模型：`backend/src/models/AibotIdentity.mjs`（新建）

```
userId              ObjectId ref User，required，index     // 系统账号
botRef              ObjectId ref AibotBot，required         // 哪台机器人
wecomUserid         String，required                       // 企微成员 userid
label               String，default ''                     // 展示用（企微昵称/备注）
status              String enum ['pending','active']，default 'pending'
identityCodeHash    String，default ''                     // 配对令牌哈希（sha256，复用 bindingCode 模式）
identityCodeExpireAt Date，default null
boundAt             Date，default null
lastMsgAt           Date，default null
timestamps: true
```

### 索引

- `{ botRef: 1, wecomUserid: 1 }` **unique** —— 同一机器人下一个人只有一条身份（防重复配对/静默覆盖）。
- `{ userId: 1, status: 1 }` 普通索引 —— H5 查「我的已配对身份」。

### 为什么必须新表（不能塞进 AibotBinding）

`backend/src/models/AibotBinding.mjs:13` `hotelId: { required: true }`，且 `:40` 有 `{userId:1, hotelId:1}` **unique** —— 它是「人 × 店」映射，结构上装不下「人 × 企微身份」。

### 口令复用

`backend/src/aibot/bindingCode.mjs` 已是完整件，直接复用：`generateBindingCode()` → `HR-XXXXXX`（6 位、去易混淆字符 I/O/0/1）、`BINDING_CODE_TTL_MS = 15 * 60 * 1000`、`hashBindingCode()`（sha256）、`isBindingCodeValid()`、`isBindingCodeExpired()`。

### 索引注册

`backend/src/config/syncIndexes.mjs`：`MODELS` 数组追加 `AibotIdentity`（当前为 `[ScrapeJob, AibotBot, AibotBinding, UserGroup]`，`:15`）。

---

## 四、单聊路由（改 `backend/src/aibot/commandRouter.mjs`）

### 4.1 放行单聊

`:453` 守卫改为区分 chattype：

```js
if (!body) return HANDLER_NO_REPLY;
if (body.chattype === 'single') return handleSingleChat(frameInfo, deps);
if (body.chattype !== 'group') return HANDLER_NO_REPLY;
```

**群分支现有逻辑一行不改**（零回归风险）；单聊走独立函数 `handleSingleChat`。

### 4.2 单聊回复路径

- 回复用 `client.replyStream(frame, streamId, content, true)`（`client.d.ts:46`），与群一致。
- 单聊**无 `chatid`**（SDK 原文：`chatid` 仅群聊返回），主动推送会话 ID 用 `from.userid`（`client.d.ts:107` 原文「单聊填用户的 userid」）。故 `sendAibotMarkdown` 的 `target.chatid` 传 `wecomUserid` 即可 —— **出站代码无需分叉**。

### 4.3 单聊分支逻辑

```
handleSingleChat(frameInfo, deps):
  text = extractMentionText(body.text.content)   // 单聊无需 @，但复用同一提取逻辑
  identity = await deps.findIdentity(frameInfo.botId, body.from.userid)
  if (!identity || identity.status !== 'active'):
       → 冷启动引导文案（见 §五 A2）
       → 若 text 形如合法口令 → 尝试配对（见 §六）
  else:
       → 解析意图 → 单聊指令集分发（见 §五）
       → 更新 identity.lastMsgAt
```

---

## 五、单聊指令集与冷启动

### 5.1 冷启动（A2：先给价值，再引导）

未配对用户私聊任意内容 → 返回：

```
👋 我是 HotelRadar 酒店助手
我可以帮你随时查看门店价格、库存、竞对与 AI 定价建议。

要开始使用，请先完成一次配对：
1. 打开 App「我的 → 智能机器人与群通知」
2. 点「生成配对口令」
3. 把口令发给我（如 HR-XXXXXX）

（你也可以直接问「你能干什么」查看全部能力）
```

### 5.2 已配对的单聊指令集

| 类别 | 指令 | 单聊行为 |
|---|---|---|
| ✅ 保留 | 概览、价格、未来、库存、竞对、告警、建议、我的酒店 | 按 `identity.userId` 查（数据隔离铁律） |
| 🆕 新增 | **全部门店概览** | 一次汇总该账号全部监控门店（单聊天然「人」视角，用户核心诉求） |
| ⛔ 屏蔽 | 绑定 / 解绑 / 本群酒店 / 切换门店 | 回复「该指令需在门店群里使用」 |

「全部门店概览」输出形态（草案，逐店一行）：

```
**📊 我的门店概览**（3 家）
- 甲店：最低 ¥328 ｜ 售罄率 12% ｜ 🔴 1 条告警
- 乙店：最低 ¥456 ｜ 售罄率 0% ｜ —
- 丙店：最低 ¥288 ｜ 售罄率 45% ｜ 🟡 1 条告警
```

### 5.3 能力目录同步（`backend/src/aibot/catalog.mjs`）

- 新增 `identity` 分组或复用 `setting` 分组，登记：配对口令、查看身份、全部门店概览。
- 必须同步 `commandRouter.mjs` 的 `HANDLED_INTENT_KEYS`（`:15`）与 switch —— 两处由 `backend/test/aibotCatalog.test.mjs` 强制对齐。
- **别名冲突注意**：`overview` 的 aliases 已含「日报」、`alerts` 含「告警」，新意图须用更长短语（如「全部门店」「所有门店」「门店概览」）。

---

## 六、配对流程（单聊内）

1. 用户在 H5「我的 → 智能机器人与群通知」点「生成配对口令」→ 调用 `POST /api/aibot/identity/code`。
2. 后端：为该用户在该机器人下生成/复用一条 `AibotIdentity`（`status: 'pending'`），写 `identityCodeHash` + `identityCodeExpireAt`（15 分钟）。
3. H5 展示 `HR-XXXXXX`，提示「在企微私聊酒店助手，发送此口令」。
4. 用户私聊发送 `HR-XXXXXX` → `handleSingleChat` 识别口令 → `normalizeBindingCode()` 归一化 → 按 `identityCodeHash` 查 pending → 校验有效性与过期 → 置 `status: 'active'`、`wecomUserid`、`boundAt`，清空 hash。
5. 回执：

```
✅ 配对成功！
现在你可以直接问我：
- 「概览」看全部门店今日情况
- 「告警」看最近预警
- 「建议」获取 AI 定价建议
```

### 约束

- 一个企微账号在一个机器人下只配一个系统账号：`{botRef, wecomUserid}` unique。
- 重复配对（同一 userid 已有 active 身份）：明确提示「你的企微账号已配对账号 X，如需更换请先在 App 解绑」，**不静默覆盖**。
- 口令无效/过期：提示重新生成。

---

## 七、API 与前端改动

### 7.1 后端路由（`backend/src/routes/aibot.mjs`）

| 方法 | 路径 | 用途 |
|---|---|---|
| `POST` | `/api/aibot/identity/code` | 生成配对令牌（限流） |
| `GET` | `/api/aibot/identities` | 查看本人已配对身份 |
| `DELETE` | `/api/aibot/identities/:id` | 解绑身份 |

均为 `authenticate` 保护，且仅操作 `req.user._id` 名下记录。

### 7.2 H5（`frontend-h5/src/pages/RobotNotice.vue`）

- 新增「**单聊配对**」卡片（位于机器人卡片之后）：
  - 未配对：按钮「生成配对口令」→ 复用现有口令展示弹窗（`RobotNotice.vue:182-200` 的 `绑定口令` 弹窗模式）。
  - 已配对：展示 `✅ 已配对：{label}` + 「解绑」按钮。
- `frontend-h5/src/services/aibot.ts` 新增 API 封装。

---

## 八、安全与边界

1. **身份冒用**：口令 6 位 / 15 分钟 / 单次消费 / sha256 哈希入库，与群绑定同强度；H5 可查看并解绑已配对身份。
2. **数据隔离铁律不变**：单聊所有查询按 `identity.userId` 限定，绝不跨账号（与群聊 `binding.userId` 同一原则）。
3. **令牌轰炸**：`POST /identity/code` 需限流（复用现有 `rateLimiter` 模式）。
4. **群聊零回归**：群分支代码一行不改，单聊走独立函数。

---

## 九、修改文件清单

| 文件 | 改动 |
|---|---|
| `backend/src/models/AibotIdentity.mjs` | **新建**模型 |
| `backend/src/config/syncIndexes.mjs` | `MODELS` 追加 `AibotIdentity` |
| `backend/src/aibot/commandRouter.mjs` | `:453` 单聊放行 + `handleSingleChat` + 单聊指令集 + 配对流程 |
| `backend/src/aibot/catalog.mjs` | 新增配对/身份/全部门店概览意图 |
| `backend/src/aibot/daemon.mjs` | buildDbDeps 新增 `findIdentity`/`upsertIdentity`/`activateIdentity`/`listUserHotelsWithStats` |
| `backend/src/routes/aibot.mjs` | 新增 3 个 identity 接口 |
| `frontend-h5/src/pages/RobotNotice.vue` | 新增「单聊配对」卡片 |
| `frontend-h5/src/services/aibot.ts` | 新增 API 封装 |
| `backend/test/aibotSingleChat.test.mjs` | **新建**测试 |
| `backend/test/aibotCatalog.test.mjs` | 对齐新增意图 |

---

## 十、验收标准

1. 单聊机器人任意内容 → 未配对时收到冷启动引导（A2 文案）。
2. `POST /identity/code` 生成口令 → 私聊发送口令 → 回复配对成功 → 再发「概览」得到该账号数据。
3. 单聊发「绑定」「切换」等群语义指令 → 回复「该指令需在门店群里使用」。
4. 单聊「全部门店概览」→ 列出该账号全部监控门店。
5. 群聊现有全部行为（13 条指令 + 绑定/解绑/一群多店）**零回归**，`backend/test/aibotCommandRouter.test.mjs` 全绿。
6. 重复配对同 userid → 明确提示，不覆盖。
7. 数据隔离：单聊查询严格限定 `identity.userId`。

---

## 十一、未决/待确认

- 单聊「全部门店概览」的排序规则（按告警优先？按最低价？按添加时间？）—— 建议 **告警优先，其次添加时间**，待实现前确认。
- 是否需要「单聊内也能解绑对应企微身份的映射」（H5 已有解绑入口，单聊暂不提供）。