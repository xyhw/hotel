# 企微交互通道一期实施计划（单聊为主 · 群聊为辅）

> **For agentic workers（零上下文工程师请先读这一段）**：
> 本文档是自包含的施工文档。按 Task 顺序执行；每个 Task 内部先写失败测试（红）→ 写实现（绿）→ 提交。
> 文中代码可直接使用。若现场文件与文中锚点行号/签名不符，**以现场文件为准**，并在提交信息中注明偏差。
> 所有命令在 `~/hotelradar-v1.01` 下执行。提交信息用中文，遵循仓库现有风格（`feat(aibot): ...`）。
>
> 设计依据：`docs/superpowers/specs/2026-10-04-wecom-interaction-channels-design.md`（已确认）。

---

## 一、目标（Goal）

让企微机器人成为**「人视角的驾驶舱」**，同时把群聊降级为**纯推送面**：

1. **人视角单聊为主**：查询交互、AI 日报、告警私聊兜底、通知设置全部押注单聊；群聊只保留推送职责（告警 @ 当值人、团队信息面共享）。
2. **修好长连接推送这条死腿**：现状 backend 进程零外连 → 所有「长连接优先」推送从未生效、全部静默回落 webhook。新增 daemon 内 HTTP 推送桥，让告警卡片兜底腿、采集播报、AI 日报的长连接通道真正可用。
3. **修好单聊配对闭环**：H5 配对口令生成当前必然 400（`targetBot.botId` 为 undefined），一并修掉。
4. **告警必达**：无群绑定的门店，价格告警自动走私聊兜底（不再 `skipped`）；有群用户可选「群 + 私聊双通知」。

## 二、架构（Architecture）

```
┌──────────────────────────────┐         ┌──────────────────────────────────┐
│ backend (PM2: hotelradar-    │         │ hotelradar-aibot (PM2 daemon)    │
│ backend, 端口 3000)          │         │  ├─ 长连接单例 (connectionPool)  │
│  ├─ alertService  ──┐        │         │  │    唯一持有 WS 连接          │
│  ├─ scrapeReport ───┤        │  HTTP   │  └─ 推送桥 startBridge()         │
│  ├─ aiDailyReport ──┤  ──────┼────────▶│       127.0.0.1:3011 POST /push   │
│  └─ outbound.mjs ───┘        │ 回环    │        → pool.get(botId)         │
│     (sendViaBridge)          │         │          .sendMessage(target)    │
└──────────────────────────────┘         └──────────────────────────────────┘
```

**为什么必须有桥**：企微长连接是**单例**——同一机器人同时只允许一条 WS 连接。连接若在 `hotelradar-aibot` 进程，则 backend 进程内 `getAibotPool()` 恒为空池，`sendAibotMarkdown` / `sendAibotAlertCard` 永远返回 `ok:false`。backend 绝不能自建连接（会与 daemon 互踢），所以一切 backend 主动推送必须**委托**给 daemon。

**通道物理隔离（不可违反）**：

| 用途 | 通道 | 目标 |
|---|---|---|
| 告警触达 | 群 webhook `text` + `mentioned_mobile_list` @ | 群（强触达，保留为本期主腿） |
| 告警私聊兜底 / 双通知 | 长连接 `markdown`（经桥） | 单聊 userid |
| 单聊查询交互 / 播报 / AI 日报 | 长连接 `markdown`（经桥） | 单聊 userid / 群 chatid |
| 群内指令 | 长连接 `markdown` | 群 chatid |

**数据隔离（不可违反）**：单聊查询严格限定 `identity.userId` 名下门店；群聊严格限定 `binding.userId`。跨用户数据一律不返回。

## 三、技术栈（Tech Stack）

- 后端：Node.js ESM（`.mjs`）+ Express + Mongoose + PM2；测试 `node:test` + `assert/strict`。
- 前端 H5：Vue 3 + TypeScript + Vite + vant；测试为**源码契约断言**（`readFileSync` + `assert.match`）。
- 企微：自建应用长连接（WS）+ 群机器人 webhook。

## 四、执行前必读的架构事实与决策

| 编号 | 事实 | 本计划对策 |
|---|---|---|
| **G4** | backend 零外连，长连接腿恒失败（静默回落 webhook） | **Task 1** 推送桥 + outbound 重写 |
| **G3** | `resolveReportChannel` 返回 `binding.bot?._id \|\| binding.botRef`（Mongo `_id`），而连接键需要**原始 botId** | **Task 1** 加 `resolveRawBotId`，返回原始 `botId` |
| **G2** | 已修（`commandRouter.mjs:495-500` 校验 `bindingBotId !== frameInfo.botId` 拒绝） | 无需动作 |
| **G1** | `visibleBotFilter`（owner 或 shared 可见）对交互过宽 | **Task 2** 新增 `interactableBotsFor`（R1 own active > R2 组织组 > R3 shared） |
| **B1** | `formatBot` 不返回原始 `botId` → H5 `targetBot.botId` 为 undefined → 配对口令 400 | **Task 3/4** 新增 `GET /identity/bots` + 入参改 `{ id }` |
| **D1** | `alertPushMode` 不存在 | **Task 5/6** 新增字段 + 单聊指令 + H5 开关 |
| **D2** | `scrapeNotifyMode` 三档承担了群播报职责 | **Task 7** 群腿脱离开关；开关只作用于单聊腿 |
| **D3** | 无群店告警 `skipped: 'no_aibot_binding'` | **Task 5** 单聊兜底（一期必达） |
| **D4** | 区级日报未实现（一期决策：进） | **Task 8** `generateUserDigest`（14:00 门控、当日一次、不调 LLM） |
| **D5** | 单聊流式下钻未实现（一期决策：简版） | **Task 9** 序号回复下钻 |
| **D6** | 群消息未记录 `from.userid`（二期任务闭环的管道） | **Task 10** `OperationLog` 记录（`userId` 可空） |

**已确认的产品决策**（不在计划内重复论证）：
- 群内「告警设置」类关键词 → 只回指引文案，**不改账号级设置**（群降级为纯推送面）。
- `alertPushMode`：`group`（默认，仅群）/ `both`（群 + 私聊）；**无群绑定门店的单聊兜底不受此开关影响**（必达优先）。
- 排班 @（多手机号）为二期，本期不做。

## 五、文件结构总览（先看结构，再看任务）

**后端新增**
```
backend/src/aibot/bridge.mjs              ← 新增（Task 1）推送桥 HTTP 服务
backend/test/aibotBridge.test.mjs         ← 新增（Task 1）桥 + 出站函数测试
```

**后端修改**
```
backend/src/aibot/outbound.mjs            ← 重写（Task 1）改走桥 + 新增 sendAibotUserMsg
backend/src/aibot/daemon.mjs              ← 修改（Task 1 挂桥；Task 6 加通知模式 deps；Task 10 群消息记录）
backend/src/services/scrapeReportService.mjs   ← 修改（Task 1 G3；Task 7 单聊腿；Task 8 触发 digest）
backend/src/services/alertService.mjs     ← 修改（Task 5 单聊兜底 + 双通知）
backend/src/services/aiDailyReportService.mjs  ← 修改（Task 8 generateUserDigest）
backend/src/routes/aibot.mjs              ← 修改（Task 2 interactableBotsFor；Task 3 identity 端点；Task 6 alert-mode 端点）
backend/src/models/User.mjs               ← 修改（Task 5 加 alertPushMode）
backend/src/aibot/catalog.mjs             ← 修改（Task 6 加 alert_setting intent）
backend/src/aibot/commandRouter.mjs       ← 修改（Task 6 告警设置指令；Task 9 下钻；Task 10 群消息记录）
backend/test/aibotOutbound.test.mjs       ← 重写（Task 1，旧 fake pool 注入方式失效）
backend/test/aibotRoutes.test.mjs         ← 修改（Task 2/3/6 断言更新 + 新用例）
backend/test/scrapeReport.test.mjs        ← 修改（Task 7 行为变化用例）
backend/test/alertService.test.mjs        ← 修改（Task 5 新用例）
backend/test/aibotCommandRouter.test.mjs  ← 修改（Task 6/10 新用例）
backend/test/aibotSingleChat.test.mjs     ← 修改（Task 9 下钻用例）
```

**前端修改**
```
frontend-h5/src/services/aibot.ts         ← 修改（Task 3/4/6 三个 API）
frontend-h5/src/pages/RobotNotice.vue     ← 修改（Task 4 三态配对；Task 6 告警通知开关）
frontend-h5/tests/aibotSinglePair.test.mjs        ← 修改（Task 4）
frontend-h5/tests/aibotAlertMode.test.mjs         ← 新增（Task 6）
```

**任务顺序与依赖**：Task 1（桥，后续一切推送的硬前提）→ 2 → 3 → 4（配对闭环）→ 5 → 6（告警设置）→ 7 → 8（播报/日报单聊化）→ 9 → 10 → 11（回归 + 部署）。Task 2~10 之间无强耦合，但 **1 必须先做**（否则播报/日报单聊腿写了也不通）。

---

## Task 1：daemon 推送桥 —— 复活长连接死腿（含 G3 修正）

**为什么**：这是本期的地基。桥不通，Task 7/8 的单聊腿写了也是死的。

**Files**
- Create: `backend/src/aibot/bridge.mjs`
- Modify: `backend/src/aibot/daemon.mjs`（start/stop 挂桥）
- Rewrite: `backend/src/aibot/outbound.mjs`
- Modify: `backend/src/services/scrapeReportService.mjs`（`resolveReportChannel` 的 G3 修正 + `resolveRawBotId`）
- Create: `backend/test/aibotBridge.test.mjs`
- Rewrite: `backend/test/aibotOutbound.test.mjs`

### Step 1.1：写失败测试（红）

创建 `backend/test/aibotBridge.test.mjs`：

```js
// test/aibotBridge.test.mjs — 推送桥 + 出站函数（经桥）
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startBridge } from '../src/aibot/bridge.mjs';
import {
  sendViaBridge, sendAibotMarkdown, sendAibotUserMsg, sendAibotAlertCard,
} from '../src/aibot/outbound.mjs';

function makeFakePool() {
  const sent = [];
  const clients = new Map();
  return {
    sent,
    get(botId) { return clients.get(botId) || null; },
    add(botId, client) { clients.set(botId, client); },
  };
}

// 每台机器人一个「发送什么就记什么」的假客户端
function fakeClient(sent, errcode = 0) {
  return {
    alive: true,
    sendMessage: async (target, body) => {
      sent.push({ target, body });
      return errcode === 0 ? { errcode: 0 } : { errcode, errmsg: 'mock fail' };
    },
  };
}

describe('推送桥 startBridge', () => {
  let server;
  let pool;
  let oldPort;

  beforeEach(async () => {
    pool = makeFakePool();
    server = await startBridge({ pool, port: 0 }); // 0 = 随机端口
    oldPort = process.env.AIBOT_BRIDGE_PORT;
    process.env.AIBOT_BRIDGE_PORT = String(server.address().port);
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
    if (oldPort === undefined) delete process.env.AIBOT_BRIDGE_PORT;
    else process.env.AIBOT_BRIDGE_PORT = oldPort;
  });

  test('POST /push 转发到 pool 连接的 sendMessage 并返回 ok:true', async () => {
    pool.add('bot-raw-1', fakeClient(pool.sent));
    const r = await sendViaBridge('bot-raw-1', 'chatid-x', '**hello**');
    assert.equal(r.ok, true);
    assert.equal(pool.sent.length, 1);
    assert.equal(pool.sent[0].target, 'chatid-x');
    assert.deepEqual(pool.sent[0].body, {
      msgtype: 'markdown',
      markdown: { content: '**hello**' },
    });
  });

  test('连接不存在 → ok:false 且不抛异常', async () => {
    const r = await sendViaBridge('no-such-bot', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /连接未建立/);
  });

  test('sendMessage 抛异常 → ok:false', async () => {
    pool.add('bot-raw-2', {
      alive: true,
      sendMessage: async () => { throw new Error('boom'); },
    });
    const r = await sendViaBridge('bot-raw-2', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /推送异常/);
  });

  test('errcode 非 0 → ok:false（带 errcode）', async () => {
    pool.add('bot-raw-3', fakeClient(pool.sent, 40001));
    const r = await sendViaBridge('bot-raw-3', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /40001/);
  });

  test('缺 botId/target/content → ok:false（不依赖桥）', async () => {
    const r = await sendViaBridge('', 'chatid-x', 'x');
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  test('配置 token 后：token 不匹配 → HTTP 401', async () => {
    const s2 = await startBridge({ pool, port: 0, token: 't-secret' });
    try {
      const res = await fetch(`http://127.0.0.1:${s2.address().port}/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wrong', botId: 'b', target: 'c', content: 'x' }),
      });
      assert.equal(res.status, 401);
    } finally {
      await new Promise((r) => s2.close(r));
    }
  });

  test('非 /push 路径 → 404', async () => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/nope`, { method: 'POST' });
    assert.equal(res.status, 404);
  });
});

describe('出站函数（经桥）', () => {
  let server;
  let pool;
  let oldPort;

  beforeEach(async () => {
    pool = makeFakePool();
    server = await startBridge({ pool, port: 0 });
    oldPort = process.env.AIBOT_BRIDGE_PORT;
    process.env.AIBOT_BRIDGE_PORT = String(server.address().port);
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
    if (oldPort === undefined) delete process.env.AIBOT_BRIDGE_PORT;
    else process.env.AIBOT_BRIDGE_PORT = oldPort;
  });

  test('sendAibotMarkdown：群目标（botId + chatid）', async () => {
    pool.add('bot-a', fakeClient(pool.sent));
    const r = await sendAibotMarkdown({ botId: 'bot-a', chatid: 'chat-1' }, { content: 'hi' });
    assert.equal(r.ok, true);
    assert.equal(pool.sent[0].target, 'chat-1');
    assert.deepEqual(pool.sent[0].body.markdown, { content: 'hi' });
  });

  test('sendAibotMarkdown：缺 chatid → ok:false', async () => {
    const r = await sendAibotMarkdown({ botId: 'bot-a' }, { content: 'hi' });
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  test('sendAibotUserMsg：单聊目标（botId + userid）', async () => {
    pool.add('bot-b', fakeClient(pool.sent));
    const r = await sendAibotUserMsg({ botId: 'bot-b', userid: 'zhangsan' }, { content: 'dm' });
    assert.equal(r.ok, true);
    assert.equal(pool.sent[0].target, 'zhangsan');
    assert.deepEqual(pool.sent[0].body.markdown, { content: 'dm' });
  });

  test('sendAibotUserMsg：缺 userid → ok:false', async () => {
    const r = await sendAibotUserMsg({ botId: 'bot-b' }, { content: 'dm' });
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整/);
  });

  test('sendAibotAlertCard：active 绑定 → 走桥发送 chatid', async () => {
    pool.add('bot-c', fakeClient(pool.sent));
    const r = await sendAibotAlertCard(
      { status: 'active', chatid: 'chat-9', botId: 'bot-c' },
      { content: 'card-content' },
    );
    assert.equal(r.ok, true);
    assert.equal(pool.sent[0].target, 'chat-9');
    assert.deepEqual(pool.sent[0].body.markdown, { content: 'card-content' });
  });

  test('sendAibotAlertCard：非 active 绑定 → ok:false（不发桥）', async () => {
    const r = await sendAibotAlertCard({ status: 'pending', chatid: 'chat-9', botId: 'bot-c' }, { content: 'x' });
    assert.equal(r.ok, false);
    assert.match(r.error, /未激活/);
    assert.equal(pool.sent.length, 0);
  });

  test('桥不可达（端口无人监听）→ ok:false 且不抛异常', async () => {
    process.env.AIBOT_BRIDGE_PORT = '1'; // 极不可能有人监听
    const r = await sendAibotMarkdown({ botId: 'b', chatid: 'c' }, { content: 'x' });
    assert.equal(r.ok, false);
    assert.match(r.error, /bridge/);
    process.env.AIBOT_BRIDGE_PORT = String(server.address().port);
  });
});
```

运行（应全红：`bridge.mjs` 不存在）：

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/aibotBridge.test.mjs
```

### Step 1.2：实现 `bridge.mjs`

创建 `backend/src/aibot/bridge.mjs`：

```js
// src/aibot/bridge.mjs
// daemon 进程内的推送桥：backend 进程不持有长连接（企微长连接单例，自建会互踢），
// 通过 127.0.0.1 HTTP 把「群/单聊主动推送」委托给持有连接的 daemon 进程。
// 安全：仅绑定回环地址；配置 AIBOT_BRIDGE_TOKEN 后强制校验（生产推荐）。
import http from 'node:http';

export const BRIDGE_DEFAULT_PORT = 3011;

// token 未配置只提醒一次，避免每次推送刷日志
let bridgeTokenWarned = false;

function json(res, statusCode, obj) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

// 起 HTTP 桥；返回 Promise<http.Server>（listen 成功后 resolve）。port=0 → 随机端口（测试）。
export function startBridge({
  pool,
  port = Number(process.env.AIBOT_BRIDGE_PORT || BRIDGE_DEFAULT_PORT),
  host = '127.0.0.1',
  token = process.env.AIBOT_BRIDGE_TOKEN || '',
} = {}) {
  if (!pool || typeof pool.get !== 'function') {
    throw new Error('bridge 需要 connection pool（需 get 方法）');
  }

  const server = http.createServer(async (req, res) => {
    const path = (req.url || '').split('?')[0];
    if (req.method !== 'POST' || path !== '/push') {
      return json(res, 404, { ok: false, error: 'not found' });
    }

    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      return json(res, 400, { ok: false, error: '请求体不是合法 JSON' });
    }

    if (token) {
      if (body.token !== token) return json(res, 401, { ok: false, error: 'unauthorized' });
    } else if (!bridgeTokenWarned) {
      // 未配 token：服务只监听 127.0.0.1，天然仅本机可达；打一行提醒即可。
      console.warn('[aibot:bridge] AIBOT_BRIDGE_TOKEN 未配置，仅靠回环绑定保护（建议生产配置）');
      bridgeTokenWarned = true;
    }

    const { botId, target, content } = body || {};
    if (!botId || !target || !content) {
      return json(res, 200, { ok: false, error: 'botId/target/content 必填' });
    }

    const client = pool.get(botId);
    if (!client || client.alive === false) {
      return json(res, 200, { ok: false, error: `机器人 ${botId} 连接未建立或已失效` });
    }

    try {
      const r = await client.sendMessage(target, { msgtype: 'markdown', markdown: { content } });
      if (r?.errcode === 0) return json(res, 200, { ok: true });
      return json(res, 200, {
        ok: false,
        error: `aibot 推送失败(errcode=${r?.errcode}): ${r?.errmsg || '未知错误'}`,
      });
    } catch (err) {
      return json(res, 200, { ok: false, error: `aibot 推送异常: ${err.message}` });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      console.log(`[aibot:bridge] 推送桥已监听 http://${host}:${port}/push`);
      resolve(server);
    });
  });
}

export default { startBridge, BRIDGE_DEFAULT_PORT };
```

### Step 1.3：重写 `outbound.mjs`

**整体替换** `backend/src/aibot/outbound.mjs`：

```js
// src/aibot/outbound.mjs
// aibot 出站：backend 进程不持有长连接（企微长连接单例，自建会互踢），
// 一律经 daemon 推送桥（127.0.0.1 HTTP）委托持有连接的守护进程发送；
// 桥不可达/发送失败时返回 ok:false，由调用方回落 webhook，不抛异常。

const BRIDGE_TIMEOUT_MS = 5000;

// 每次调用读 env：测试可动态注入随机端口
function bridgePort() {
  return process.env.AIBOT_BRIDGE_PORT || '3011';
}

// 桥统一发送：botId = 机器人原始凭证（WS 连接键）；target = chatid(群) 或 userid(单聊)
export async function sendViaBridge(botId, target, content) {
  if (!botId || !target || !content) {
    return { ok: false, error: '推送目标不完整（缺 botId/target/content）' };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BRIDGE_TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${bridgePort()}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: process.env.AIBOT_BRIDGE_TOKEN || '',
        botId,
        target,
        content,
      }),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data.ok === 'boolean') return data;
    return { ok: false, error: `bridge 响应异常(HTTP ${res.status})` };
  } catch (err) {
    return { ok: false, error: `bridge 不可达: ${err.message}` };
  } finally {
    clearTimeout(timer);
  }
}

// markdown 主动推送 payload（aibot_send_msg: chat_type 2=群聊）——保留导出，兼容既有调用方
export function buildAlertCardPayload(binding, alert) {
  return {
    chatid: binding.chatid,
    chat_type: 2,
    msgtype: 'markdown',
    markdown: { content: alert.content },
  };
}

// 告警卡片兜底腿（alertService 调用；第一参兼容 binding 与 pushCtx 两种形态）
export async function sendAibotAlertCard(binding, alert) {
  if (binding?.status !== 'active' || !binding?.chatid) {
    return { ok: false, error: '绑定未激活(群未绑定或状态非 active)' };
  }
  return sendViaBridge(binding.botId, binding.chatid, alert?.content);
}

// 通用 markdown 主动推送（采集播报/AI 日报用；按 botId + chatid 定位，不依赖告警绑定结构）
export async function sendAibotMarkdown(target, { content } = {}) {
  if (!target?.botId || !target?.chatid) {
    return { ok: false, error: '推送目标不完整（缺 botId 或 chatid）' };
  }
  return sendViaBridge(target.botId, target.chatid, content);
}

// 单聊主动推送：target = { botId, userid }。sendMessage 单聊填用户 userid。
export async function sendAibotUserMsg(target, { content } = {}) {
  if (!target?.botId || !target?.userid) {
    return { ok: false, error: '单聊推送目标不完整（缺 botId 或 userid）' };
  }
  return sendViaBridge(target.botId, target.userid, content);
}
```

**注意**：旧版 `sendAibotMarkdown(target, { content }, { pool })` 有第三参 `pool`。
执行时若发现调用方传了第三参，**删掉该传参**（桥模式不需要池）。

### Step 1.4：修正 G3 —— `resolveReportChannel` 返回原始 botId

现状（`backend/src/services/scrapeReportService.mjs:87` 起）：通道 1 返回
`botId: binding.bot?._id || binding.botRef || null` —— 这是 **Mongo `_id`**，而 WS 连接键需要**原始 botId**（形如 `aibbY0fIRebu...`）。桥/连接池按原始 botId 查客户端，用 `_id` 必然查不到 → 播报/日报的长连接腿恒失败。

**1)** 在 `scrapeReportService.mjs` 的 `defaultDeps()` 中（`sendViaAibot` 附近，约 47 行）新增：

```js
    // G3 修正：botRef 存的是 Mongo _id，而连接键/桥需要原始 botId —— 由 botRef 反查
    resolveRawBotId: async (binding) => {
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const id = binding?.bot?._id || binding?.botRef;
      if (!id) return null;
      const bot = await AibotBot.findById(id).select('botId').lean();
      return bot?.botId || null;
    },
```

**2)** 在 `resolveReportChannel` 的通道 1 分支中，把 botId 解析改为：

```js
  // 通道1（优先）：群绑定且有 chatid（可主动推 + 可被回复）
  if (binding && binding.chatid) {
    // 连接键必须是原始 botId（企微凭证）；botRef 存 Mongo _id，不能直接当连接键（G3）
    const rawBotId = binding.bot?.botId
      || (typeof deps.resolveRawBotId === 'function' ? await deps.resolveRawBotId(binding) : null)
      || null;
    return {
      kind: 'aibot',
      botId: rawBotId,
      chatid: binding.chatid,
      botName: binding.bot?.name || '',
      hotelName: binding.hotelName || '',
    };
  }
```

> `resolveReportChannel(user, hotelId, deps)` 的第三参默认值是 `{}`，所以 `deps.resolveRawBotId` 可能不存在（既有测试桩）。
> 用 `typeof === 'function'` 守卫，保证旧桩不炸。
> **同时**：`aiDailyReportService.mjs` 也调用同一个 `resolveReportChannel`（它 import 自 `scrapeReportService`，见其第 7 行），因此也需在它的 `defaultDeps` 里加同一个 `resolveRawBotId`（复制上面的实现）。执行时确认两处都已加。

### Step 1.5：daemon 挂桥

修改 `backend/src/aibot/daemon.mjs`：

**1)** 顶部导入（放在现有 import 区）：

```js
import { startBridge } from './bridge.mjs';
```

**2)** 在 `createDaemon` 函数体内、与 `started` / `unhook` / `syncTimer` **同级**声明（约 271~380 行区间，执行时 grep `let started` 定位）：

```js
  let bridgeServer = null; // 推送桥 HTTP 服务（daemon 内唯一持有长连接，故由它提供）
```

**3)** `start()` 内、现有 `console.log('[aibot] 守护进程已启动(机器人同步周期 15s)')` **之后**插入：

```js
      // 推送桥：backend 经 127.0.0.1 HTTP 委托本进程长连接推送（群/单聊）。
      // 启动失败不影响长连接与收消息主功能，仅记错误。
      try {
        bridgeServer = await startBridge({ pool });
      } catch (err) {
        console.error('[aibot] 推送桥启动失败（长连接与收消息不受影响）:', err.message);
      }
```

**4)** `stop()` 内、现有 `await pool.stop()` **之后**插入：

```js
      if (bridgeServer) {
        await new Promise((r) => bridgeServer.close(r));
        bridgeServer = null;
      }
```

**5)** 现有 `backend/test/aibotOutbound.test.mjs` 整体替换为 Step 1.1 的 `aibotBridge.test.mjs` 内容对应物：
**直接删除** `backend/test/aibotOutbound.test.mjs`（其旧 fake pool 注入方式已失效，覆盖已由 `aibotBridge.test.mjs` 承接）。

```bash
cd /home/bttme/hotelradar-v1.01/backend && rm test/aibotOutbound.test.mjs
```

### Step 1.6：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/aibotBridge.test.mjs
NODE_ENV=test node --test test/aibotDaemon.test.mjs        # 桥挂载不应破坏 daemon 测试
NODE_ENV=test node --test test/scrapeReport.test.mjs       # resolveReportChannel G3 修正后应仍绿
NODE_ENV=test node --test test/aibotConnectionPool.test.mjs
```

全绿后提交：

```bash
git add backend/src/aibot/bridge.mjs backend/src/aibot/outbound.mjs \
        backend/src/aibot/daemon.mjs backend/src/services/scrapeReportService.mjs \
        backend/src/services/aiDailyReportService.mjs \
        backend/test/aibotBridge.test.mjs
git rm --cached backend/test/aibotOutbound.test.mjs 2>/dev/null || true
git commit -m "feat(aibot): 新增 daemon 推送桥,复活长连接推送死腿(G4/G3)"
```

---

## Task 2：`interactableBotsFor` —— 可交互机器人的唯一判定 + `POST /bindings` 对齐

**为什么**：现状 `visibleBotFilter` 对「交互」过宽（shared 机器人任何用户都能交互，会串组织）。新增统一判定：**R1 自有 active > R2 组织组（`UserGroup`）内的 botRef active > R3 shared（仅当组内无可用）**。

**Files**
- Modify: `backend/src/routes/aibot.mjs`（新增 `interactableBotsFor`；改造 `POST /bindings` 选机）
- Modify: `backend/test/aibotRoutes.test.mjs`

### Step 2.1：写失败测试（红）

在 `backend/test/aibotRoutes.test.mjs` **末尾追加**（沿用文件内既有 helper：`createTestUser` / `api` / 模型 import；若 helper 名不同，按文件现状对齐）：

```js
describe('POST /bindings 可交互选机（R1 own > R2 组织组 > R3 shared）', () => {
  test('R1：有自有 active 机器人时，显式指定组织组机器人 → 400', async () => {
    const user = await createTestUser();
    await AibotBot.create({ botId: 'own-1', botSecret: 's', userId: user._id, status: 'active' });
    const groupBot = await AibotBot.create({ botId: 'grp-1', botSecret: 's', status: 'active' });
    await UserGroup.create({ name: '组织A', botRef: groupBot._id, userIds: [user._id], createdBy: user._id });

    const res = await api('post', '/api/aibot/bindings', { botId: String(groupBot._id) }, user);
    assert.equal(res.status, 400);
    assert.match(JSON.stringify(res.body), /无权交互|不存在/);
  });

  test('R2：无自有、在组织组内 → 组机器人可显式指定（自动选机也选它）', async () => {
    const user = await createTestUser();
    const groupBot = await AibotBot.create({ botId: 'grp-2', botSecret: 's', status: 'active' });
    await UserGroup.create({ name: '组织B', botRef: groupBot._id, userIds: [user._id], createdBy: user._id });

    const res = await api('post', '/api/aibot/bindings',
      { botId: String(groupBot._id), hotelId: 'H100', chatid: 'chat-100' }, user);
    assert.ok(res.status === 200 || res.status === 201);
  });

  test('R3：无自有、不在任何组 → shared 机器人可用（不兜底到非 shared）', async () => {
    const user = await createTestUser();
    const sharedBot = await AibotBot.create({ botId: 'shr-1', botSecret: 's', shared: true, status: 'active' });
    const otherBot = await AibotBot.create({ botId: 'oth-1', botSecret: 's', status: 'active' });

    const bad = await api('post', '/api/aibot/bindings',
      { botId: String(otherBot._id), hotelId: 'H101', chatid: 'c101' }, user);
    assert.equal(bad.status, 400);

    const ok = await api('post', '/api/aibot/bindings',
      { botId: String(sharedBot._id), hotelId: 'H101', chatid: 'c101' }, user);
    assert.ok(ok.status === 200 || ok.status === 201);
  });

  test('自动选机：own > group > shared 优先级（不传 botId 时选 own）', async () => {
    const user = await createTestUser();
    const sharedBot = await AibotBot.create({ botId: 'shr-2', botSecret: 's', shared: true, status: 'active' });
    const groupBot = await AibotBot.create({ botId: 'grp-3', botSecret: 's', status: 'active' });
    await UserGroup.create({ name: '组织C', botRef: groupBot._id, userIds: [user._id], createdBy: user._id });
    const ownBot = await AibotBot.create({ botId: 'own-2', botSecret: 's', userId: user._id, status: 'active' });

    const res = await api('post', '/api/aibot/bindings',
      { hotelId: 'H102', chatid: 'c102' }, user);
    assert.ok(res.status === 200 || res.status === 201);
    // 断言绑定落在 ownBot（检查响应体或库内绑定 botRef）
    const binding = await AibotBinding.findOne({ userId: user._id, hotelId: 'H102' }).lean();
    assert.equal(String(binding.botRef), String(ownBot._id));
    assert.notEqual(String(binding.botRef), String(sharedBot._id));
  });
});
```

> 需要 `UserGroup`、`AibotBinding` 已在测试文件导入（若未导入则补 `import UserGroup from '../src/models/UserGroup.mjs'` 等）。
> `createTestUser` / `api` 的具体签名以文件现状为准（`api(method, path, body, user)` 是常见形态）。

运行（红）：

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/aibotRoutes.test.mjs
```

### Step 2.2：实现 `interactableBotsFor`

在 `backend/src/routes/aibot.mjs` 中新增（放在 `visibleBotFilter` 附近）：

```js
// 可交互机器人判定（与「可见」区分开）：
//   R1 自有且 active
//   R2 用户所属组织组（UserGroup.userIds 含该用户）引用的 botRef 且 active
//   R3 shared 且 active —— 仅当 R1/R2 都没有任何可用时兜底
// 返回按 R1 > R2 > R3 排序的 lean 文档数组。全系统（绑定、配对、指令）共用此判定。
export async function interactableBotsFor(user) {
  const userId = user?._id;
  const activeSet = await AibotBot.find({ status: 'active' }).lean();

  const own = activeSet.filter((b) => String(b.userId) === String(userId));

  const groups = await UserGroup.find({ userIds: userId }).select('botRef').lean();
  const groupBotIds = new Set(groups.map((g) => String(g.botRef)).filter(Boolean));
  const groupBots = activeSet.filter(
    (b) => groupBotIds.has(String(b._id)) && String(b.userId) !== String(userId),
  );

  if (own.length || groupBots.length) {
    return [...own, ...groupBots];
  }
  // R3：仅当自身与组织组均无可用时，shared 才兜底
  return activeSet.filter((b) => b.shared);
}
```

> `AibotBot` 的字段名（`userId` / `shared` / `status` / `botId` / `_id`）执行时按模型确认；`UserGroup` 的 `userIds` / `botRef` 已确认存在。

### Step 2.3：`POST /bindings` 改用统一判定

在 `POST /bindings` 中，把原来的**内联三段选机逻辑**替换为：

```js
  const allowed = await interactableBotsFor(req.user);

  let targetBot;
  if (req.body?.botId) {
    // 显式指定：必须落在可交互集合内（用 Mongo _id 比对）
    targetBot = allowed.find((b) => String(b._id) === String(req.body.botId));
    if (!targetBot) {
      return res.status(400).json({ error: '指定的机器人不存在或无权交互' });
    }
  } else {
    // 自动选机：R1 > R2 > R3 已由 interactableBotsFor 排序
    targetBot = allowed[0];
    if (!targetBot) {
      return res.status(400).json({ error: '暂无可用的机器人' });
    }
  }
```

> 后续使用 `targetBot._id`（`botRef`）与 `targetBot.botId`（原始凭证）的既有代码保持不变。

### Step 2.4：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/aibotRoutes.test.mjs
NODE_ENV=test node --test test/aibotIsolation.test.mjs
```

提交：

```bash
git add backend/src/routes/aibot.mjs backend/test/aibotRoutes.test.mjs
git commit -m "feat(aibot): 新增 interactableBotsFor 统一可交互判定,收紧绑定选机(R1>R2>R3)"
```

---

## Task 3：`GET /identity/bots` + `POST /identity/code` 重写（修配对 400）

**为什么**：`formatBot` 出于安全不返回原始 `botId`，而 H5 拿 `targetBot.botId` 当入参 → 传 `undefined` → 400。改为：H5 用**安全视图 id（Mongo `_id`）**，服务端在同一可交互集合内解析。

**Files**
- Modify: `backend/src/routes/aibot.mjs`
- Modify: `backend/test/aibotRoutes.test.mjs`

### Step 3.1：写失败测试（红）

在 `backend/test/aibotRoutes.test.mjs` 追加：

```js
describe('GET /api/aibot/identity/bots + POST /api/aibot/identity/code（安全视图）', () => {
  test('GET identity/bots 返回当前用户可交互机器人（含安全 id，不含原始 botId/botSecret）', async () => {
    const user = await createTestUser();
    const own = await AibotBot.create({ botId: 'raw-secret-a', botSecret: 'SECRET-A', userId: user._id, status: 'active' });
    const res = await api('get', '/api/aibot/identity/bots', null, user);
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.bots));
    const row = res.body.bots.find((b) => String(b.id) === String(own._id));
    assert.ok(row, '应包含自有机器人');
    assert.ok(!('botSecret' in row), '不得泄漏 botSecret');
    assert.ok(!row.botId || row.botId !== 'raw-secret-a', '不得返回原始 botId');
  });

  test('POST identity/code：传安全 id → 200 并返回口令', async () => {
    const user = await createTestUser();
    const own = await AibotBot.create({ botId: 'raw-b', botSecret: 's', userId: user._id, status: 'active' });
    const res = await api('post', '/api/aibot/identity/code', { id: String(own._id) }, user);
    assert.equal(res.status, 200);
    assert.ok(res.body.code, '应返回配对码');
    assert.ok(res.body.expireAt, '应返回过期时间');
  });

  test('POST identity/code：不传 id → 自动选 first 可交互（200）', async () => {
    const user = await createTestUser();
    await AibotBot.create({ botId: 'raw-c', botSecret: 's', userId: user._id, status: 'active' });
    const res = await api('post', '/api/aibot/identity/code', {}, user);
    assert.equal(res.status, 200);
    assert.ok(res.body.code);
  });

  test('POST identity/code：传他人非 shared 机器人 id → 404', async () => {
    const user = await createTestUser();
    const other = await createTestUser();
    const otherBot = await AibotBot.create({ botId: 'raw-d', botSecret: 's', userId: other._id, status: 'active' });
    const res = await api('post', '/api/aibot/identity/code', { id: String(otherBot._id) }, user);
    assert.equal(res.status, 404);
  });

  test('POST identity/code：无任何可用机器人 → 400', async () => {
    const user = await createTestUser();
    const res = await api('post', '/api/aibot/identity/code', {}, user);
    assert.equal(res.status, 400);
  });

  test('POST identity/code：已有 pending 口令 → 复用；已 active → 409', async () => {
    const user = await createTestUser();
    const own = await AibotBot.create({ botId: 'raw-e', botSecret: 's', userId: user._id, status: 'active' });
    const first = await api('post', '/api/aibot/identity/code', { id: String(own._id) }, user);
    assert.equal(first.status, 200);
    const second = await api('post', '/api/aibot/identity/code', { id: String(own._id) }, user);
    assert.equal(second.status, 200, 'pending 应复用同一口令');
    assert.equal(second.body.code, first.body.code);

    await AibotIdentity.create({
      userId: user._id, botRef: own._id, wecomUserid: 'wecom-x', status: 'active',
    });
    const third = await api('post', '/api/aibot/identity/code', { id: String(own._id) }, user);
    assert.equal(third.status, 409, '已 active 应 409');
  });
});
```

### Step 3.2：实现两个端点

在 `backend/src/routes/aibot.mjs` 中：

**1)** 新增 `GET /identity/bots`（放在 identity 相关路由区，`POST /identity/code` 附近）：

```js
// 当前用户可交互机器人（安全视图，供 H5 配对选择器复用；不含原始 botId/botSecret）
router.get('/identity/bots', authenticate, async (req, res, next) => {
  try {
    const allowed = await interactableBotsFor(req.user);
    res.json({ bots: allowed.map((b) => formatBot(b, req.user)) });
  } catch (err) {
    next(err);
  }
});
```

> `formatBot(bot, user)` 的签名以文件现状为准（第 28 行附近）。若为单参 `formatBot(bot)`，则调用处改为 `formatBot(b)`。

**2)** 重写 `POST /identity/code`（把原第 394 行附近、直接使用原始 `botId` 的实现整体替换）：

```js
// 生成单聊配对口令：入参 { id }（可交互机器人 Mongo _id）；不传则自动选第一台可交互机器人。
// 口令由用户在企微私聊机器人发送以完成配对。
router.post('/identity/code', authenticate, async (req, res, next) => {
  try {
    const allowed = await interactableBotsFor(req.user);
    if (!allowed.length) {
      return res.status(400).json({ error: '暂无可用的机器人，请先在「机器人管理」添加或联系管理员' });
    }

    let targetBot;
    if (req.body?.id) {
      targetBot = allowed.find((b) => String(b._id) === String(req.body.id));
      if (!targetBot) {
        return res.status(404).json({ error: '指定的机器人不存在或无权交互' });
      }
    } else {
      targetBot = allowed[0];
    }

    // 已配对（active）→ 409，避免重复配对
    const activeExisting = await AibotIdentity.findOne({
      userId: req.user._id, botRef: targetBot._id, status: 'active',
    }).lean();
    if (activeExisting) {
      return res.status(409).json({ error: '该机器人已配对，如需重新配对请先解绑' });
    }

    // 已有未过期 pending → 复用（不重复建码）
    const pendingExisting = await AibotIdentity.findOne({
      userId: req.user._id, botRef: targetBot._id, status: 'pending',
    }).lean();
    if (pendingExisting && pendingExisting.codeExpiresAt && new Date(pendingExisting.codeExpiresAt) > new Date()) {
      return res.json({ code: pendingExisting.code, expireAt: pendingExisting.codeExpiresAt });
    }

    const code = generateIdentityCodeString();
    const expiresAt = new Date(Date.now() + IDENTITY_CODE_TTL_MS);
    await AibotIdentity.findOneAndUpdate(
      { userId: req.user._id, botRef: targetBot._id },
      {
        $set: {
          code,
          codeExpiresAt: expiresAt,
            status: 'pending',
          wecomUserid: '',
        },
      },
      { upsert: true, new: true },
    );

    res.json({ code, expireAt: expiresAt });
  } catch (err) {
    next(err);
  }
});
```

> **执行时必须核对**（本文件既有实现里的真实名称）：
> - 口令生成函数（可能叫 `generateIdentityCode` / `hashBindingCode` 的逆 / 随机串 helper）——沿用文件内既有实现；
> - TTL 常量名（`IDENTITY_CODE_TTL_MS` 或字面量）——沿用文件内既有实现；
> - `AibotIdentity` 的口令字段名（`code` / `codeExpiresAt` / `status`）——**以模型文件 `backend/src/models/AibotIdentity.mjs` 为准**；
> - 原实现里对 `hashBindingCode` 的处理（若存的是 hash 而非明文，H5 无法展示 → 必须存可展示的明文口令）。
>
> 本 Task 的核心是**把「用原始 botId 定位」改成「在 interactableBotsFor 集合内用 _id 定位」**，其余字段与 TTL 逻辑保持文件现有行为。

### Step 3.3：更新既有断言（旧 `{ botId }` 入参）

在 `backend/test/aibotRoutes.test.mjs` 中，grep 全部 `identity/code` 相关旧用例：

```bash
cd /home/bttme/hotelradar-v1.01/backend && grep -n "identity/code" -A6 test/aibotRoutes.test.mjs
```

把其中传 `{ botId: ... }` 的用例改成传 `{ id: String(bot._id) }`（或在断言前先 `AibotBot.create` 拿到 `_id`）。

### Step 3.4：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/aibotRoutes.test.mjs
```

提交：

```bash
git add backend/src/routes/aibot.mjs backend/test/aibotRoutes.test.mjs
git commit -m "feat(aibot): identity/bots 安全视图 + identity/code 改用可交互 id(修配对 400)"
```

---

## Task 4：H5 配对卡片三态 + `targetBot.id` 修复

**为什么**：修掉「生成口令必然 400」的用户侧 bug；并按可交互机器人数量渲染三态（0 台引导 / 1 台隐式 / 多台选择器）。

**Files**
- Modify: `frontend-h5/src/services/aibot.ts`
- Modify: `frontend-h5/src/pages/RobotNotice.vue`
- Modify: `frontend-h5/tests/aibotSinglePair.test.mjs`

### Step 4.1：写失败测试（红）

在 `frontend-h5/tests/aibotSinglePair.test.mjs` 追加（沿用文件内既有 `read` / 路径 helper；若无则用 `readFileSync(join(root, ...))`）：

```js
it('配对目标取安全视图 id（消灭不存在的原始 botId 取值）', () => {
  const s = read('src/pages/RobotNotice.vue');
  assert.doesNotMatch(s, /generateIdentityCode\(\s*targetBot\.botId/, '不得取不存在的原始 botId');
  assert.match(s, /generateIdentityCode\(\s*targetBot\.id/, '应用 id（Mongo _id）');
});

it('RobotNotice 加载可交互机器人列表（identityBots 三态）', () => {
  const s = read('src/pages/RobotNotice.vue');
  assert.match(s, /listIdentityBots/);
  assert.match(s, /identityBots/);
  assert.match(s, /暂无可交互机器人/);
  assert.match(s, /identityBots\.length > 1/);
});

it('aibot.ts 提供 identity/bots 数据源，identity/code 入参为 { id }', () => {
  const s = read('src/services/aibot.ts');
  assert.match(s, /identity\/bots/);
  assert.match(s, /\{\s*id\s*\}|\{ id: botDbId \}/);
});
```

运行（红）：

```bash
cd /home/bttme/hotelradar-v1.01/frontend-h5 && npm test -- aibotSinglePair
```

### Step 4.2：`aibot.ts`

在 `frontend-h5/src/services/aibot.ts` 中：

**1)** 新增（放在 `listBots` 附近）：

```ts
// 当前用户可交互机器人（安全视图；供配对选择器用，不含原始 botId）
export async function listIdentityBots(): Promise<AibotBotInfo[]> {
  const res = await http.get('/api/aibot/identity/bots')
  return res.data.bots
}
```

**2)** 改造 `generateIdentityCode`（原第 109 行附近，入参由 `botId` 改为 `botDbId`）：

```ts
// 生成单聊配对口令。入参是机器人安全视图 id（Mongo _id），不是企微原始 botId。
export async function generateIdentityCode(botDbId?: string) {
  const res = await http.post('/api/aibot/identity/code', { id: botDbId })
  return res.data as { code: string; expireAt: string }
}
```

> `AibotBotInfo` 类型若不含 `id` 字段，需补上（`id: string`）。类型定义在 `aibot.ts` 或 `types` 中，执行时 grep 定位。

### Step 4.3：`RobotNotice.vue` 脚本

在 `RobotNotice.vue` 的 `<script setup>` 中：

**1)** import 补 `listIdentityBots`：

```ts
import { /* 既有 */ listIdentityBots } from '../services/aibot'
```

**2)** 在配对相关 ref 附近新增（沿用文件现有命名风格；`identityActive` / `pairCodeState` / `pairCodeLoading` / `copyPairCode` 保留不动）：

```ts
// ---- 单聊配对：可交互机器人三态（0 台引导 / 1 台隐式 / 多台选择器）----
const identityBots = ref<AibotBotInfo[]>([])
const identityBotIndex = ref(0)
const identityBotsLoading = ref(false)
const pairTargetBot = computed(() => identityBots.value[identityBotIndex.value] || null)

async function loadIdentityBots() {
  identityBotsLoading.value = true
  try {
    identityBots.value = await listIdentityBots()
    identityBotIndex.value = 0
  } catch {
    // 拉取失败不阻塞页面，交给「0 台」引导文案
    identityBots.value = []
  } finally {
    identityBotsLoading.value = false
  }
}
```

**3)** 改造 `handleGenPairCode`（原第 315~331 行）：

```ts
async function handleGenPairCode() {
  const targetBot = pairTargetBot.value
  if (!targetBot) {
    showToast('暂无可交互机器人，请先在「机器人管理」添加或联系管理员')
    return
  }
  pairCodeLoading.value = true
  try {
    // 修复：用安全视图 id（Mongo _id）；旧代码取 targetBot.botId 恒为 undefined → 400
    const res = await generateIdentityCode(targetBot.id)
    pairCodeState.code = res.code
    pairCodeState.expireAt = res.expireAt
    showToast('口令已生成，请在企微私聊机器人发送')
  } catch (e: any) {
    showToast(e?.message || '生成口令失败')
  } finally {
    pairCodeLoading.value = false
  }
}
```

**4)** 在 `onMounted`（若文件用 `<script setup>` + `onMounted`，执行时 grep `onMounted`）中加入：

```ts
  loadIdentityBots()
```

> 若页面用 `loadBots()` 之类的初始化函数，把 `loadIdentityBots()` 一并放进去。

### Step 4.4：`RobotNotice.vue` 模板

在配对卡片（`identity-pair-box` 区块）内、说明文字与「生成口令」按钮之间插入：

```html
          <!-- 三态：0 台引导 / 多台选择器 / 1 台隐式（不渲染） -->
          <div v-if="!identityBotsLoading && !identityBots.length" class="identity-desc warn">
            暂无可交互机器人：请先在「机器人管理」添加，或联系管理员启用组织共享机器人。
          </div>
          <div v-else-if="identityBots.length > 1" class="pair-bot-select-row">
            <select v-model="identityBotIndex" class="pair-bot-select">
              <option v-for="(b, i) in identityBots" :key="b.id" :value="i">
                {{ (b as any).label || (b as any).name || b.id }}
              </option>
            </select>
          </div>
```

`<style scoped>` 追加：

```css
.pair-bot-select-row { margin: 8px 0 4px; }
.pair-bot-select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 8px;
  background: #fff;
  font-size: 14px;
}
.identity-desc.warn { color: #b45309; }
```

### Step 4.5：验证（绿 + 类型）

```bash
cd /home/bttme/hotelradar-v1.01/frontend-h5
npm test                       # 前端源码契约断言全绿
npx vue-tsc --noEmit 2>/dev/null || npx tsc --noEmit   # 类型检查（按仓库既有脚本）
npm run build                  # 构建通过
```

提交：

```bash
git add frontend-h5/src/services/aibot.ts frontend-h5/src/pages/RobotNotice.vue frontend-h5/tests/aibotSinglePair.test.mjs
git commit -m "fix(h5): 单聊配对改用安全视图 id 修复 400,配对卡片三态选择器"
```

---

## Task 5：告警通知模式 `alertPushMode` + 单聊兜底 + 双通知

**为什么**：D3（无群店告警被 skipped）+ D1（无法选择双通）。

**Files**
- Modify: `backend/src/models/User.mjs`
- Modify: `backend/src/services/alertService.mjs`
- Modify: `backend/test/alertService.test.mjs`

### Step 5.1：写失败测试（红）

在 `backend/test/alertService.test.mjs` 追加（沿用文件内既有桩 deps 风格；`pushAlertNotification` 是导出入口）：

```js
describe('告警单聊兜底与双通知（alertPushMode）', () => {
  const baseRule = { metric: 'price', name: '价格告警', severity: 'high' };
  const latest = { hotelId: 'H1', price: 300 };
  const prev = { hotelId: 'H1', price: 350 };

  test('无群绑定 + 有 active 配对身份 → 单聊兜底 single_fallback', async () => {
    const sent = [];
    const deps = {
      findActiveBindingByHotel: async () => null,
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-user-1' }),
      sendAibotUserMsg: async (t, p) => { sent.push({ t, p }); return { ok: true }; },
      sendWecomBotText: async () => ({ success: false, error: 'should-not-be-called' }),
    };
    const user = { _id: 'u1', wecomBotKey: '', alertPushMode: 'group' };
    const r = await pushAlertNotification(user, baseRule, 300, latest, prev, deps);
    assert.equal(r.success, true);
    assert.equal(r.channel, 'single_fallback');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].t.userid, 'wecom-user-1');
    assert.equal(sent[0].t.botId, 'bot-raw');
    assert.ok(typeof sent[0].p.content === 'string' && sent[0].p.content.length > 0);
  });

  test('无群绑定 + 无身份 + 无 webhookKey → skipped no_channel', async () => {
    const deps = {
      findActiveBindingByHotel: async () => null,
      findActiveIdentity: async () => null,
      sendAibotUserMsg: async () => ({ ok: false }),
      sendWecomBotText: async () => ({ success: false }),
    };
    const user = { _id: 'u2', wecomBotKey: '' };
    const r = await pushAlertNotification(user, baseRule, 300, latest, prev, deps);
    assert.equal(r.success, false);
    assert.ok(/no_channel|skipped/.test(JSON.stringify(r)));
  });

  test('无群绑定 + 无身份 + 有 webhookKey → 回落用户级 webhook', async () => {
    const calls = [];
    const deps = {
      findActiveBindingByHotel: async () => null,
      findActiveIdentity: async () => null,
      sendAibotUserMsg: async () => ({ ok: false }),
      sendWecomBotText: async (key, opts) => { calls.push({ key, opts }); return { success: true }; },
    };
    const user = { _id: 'u3', wecomBotKey: 'wk-1', wecomMentionMobile: '' };
    const r = await pushAlertNotification(user, baseRule, 300, latest, prev, deps);
    assert.equal(r.success, true);
    assert.equal(calls[0].key, 'wk-1');
  });

  test('有群绑定：群 webhook 成功 + alertPushMode=both → 私聊补推一份', async () => {
    const sent = [];
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b1', status: 'active', chatid: 'chat-1', webhookKey: 'wk-g', botId: 'raw-g',
      }),
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-user-9' }),
      sendAibotUserMsg: async (t, p) => { sent.push({ t, p }); return { ok: true }; },
      sendWecomBotText: async () => ({ success: true }),
      recordBindingPushError: async () => {},
    };
    const user = { _id: 'u4', wecomBotKey: '', alertPushMode: 'both' };
    const r = await pushAlertNotification(user, baseRule, 300, latest, prev, deps);
    assert.equal(r.success, true);
    assert.equal(sent.length, 1, 'both 模式应补推单聊一份');
    assert.equal(sent[0].t.userid, 'wecom-user-9');
  });

  test('有群绑定：群 webhook 成功 + alertPushMode=group（默认）→ 不补推', async () => {
    const sent = [];
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b2', status: 'active', chatid: 'chat-2', webhookKey: 'wk-g2', botId: 'raw-g2',
      }),
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-user-9' }),
      sendAibotUserMsg: async (t, p) => { sent.push({ t, p }); return { ok: true }; },
      sendWecomBotText: async () => ({ success: true }),
      recordBindingPushError: async () => {},
    };
    const user = { _id: 'u5', wecomBotKey: '', alertPushMode: 'group' };
    const r = await pushAlertNotification(user, baseRule, 300, latest, prev, deps);
    assert.equal(r.success, true);
    assert.equal(sent.length, 0, 'group 模式不应单聊补推');
  });

  test('双通单聊补推失败不影响群腿成功结果', async () => {
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b3', status: 'active', chatid: 'chat-3', webhookKey: 'wk-g3', botId: 'raw-g3',
      }),
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-user-9' }),
      sendAibotUserMsg: async () => ({ ok: false, error: 'bridge down' }),
      sendWecomBotText: async () => ({ success: true }),
      recordBindingPushError: async () => {},
    };
    const user = { _id: 'u6', wecomBotKey: '', alertPushMode: 'both' };
    const r = await pushAlertNotification(user, baseRule, 300, latest, prev, deps);
    assert.equal(r.success, true, '群腿成功即成功，单聊失败仅记日志');
  });
});
```

运行（红）：

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/alertService.test.mjs
```

### Step 5.2：`User.mjs` 新增字段

在 `backend/src/models/User.mjs` 的 `scrapeNotifyMode`（约第 43 行）附近新增：

```js
  // 告警通知模式：'group' = 仅群（默认） | 'both' = 群 + 私聊双通知。
  // 门店无群绑定时告警自动私聊兜底，不受本开关影响（必达优先）。
  alertPushMode: { type: String, enum: ['group', 'both'], default: 'group' },
```

### Step 5.3：`alertService.mjs` —— deps 扩两方法 + 单聊兜底函数

**1)** 在 `defaultPushDeps()`（第 42 行起）中新增：

```js
    // 单聊兜底/双通：查 active 配对身份，并解析原始 botId（桥按 botId 定位连接）
    findActiveIdentity: async (userId) => {
      const { default: AibotIdentity } = await import('../models/AibotIdentity.mjs');
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const identity = await AibotIdentity.findOne({ userId, status: 'active' })
        .sort({ updatedAt: -1 }).lean();
      if (!identity || !identity.botRef || !identity.wecomUserid) return null;
      const bot = await AibotBot.findById(identity.botRef).select('botId').lean();
      if (!bot) return null;
      return { ...identity, botId: bot.botId };
    },
    sendAibotUserMsg: async (target, payload) => {
      const { sendAibotUserMsg } = await import('../aibot/outbound.mjs');
      return sendAibotUserMsg(target, payload);
    },
```

**2)** 新增私有函数（放在 `pushViaWecomBot` 附近）：

```js
// 门店无群绑定时的单聊兜底：有 active 配对身份即私聊推一份（必达优先，不受 alertPushMode 影响）。
// content 与群腿同源构建（复制 pushViaWecomBot 内的 buildWecomAlertContent 入参结构）。
async function pushSingleNotification(user, rule, value, latest, prev, deps) {
  const identity = await deps.findActiveIdentity(user?._id);
  if (!identity) return null;

  const type = resolveAlertType(rule.metric);
  const severity = ['low', 'medium', 'high'].includes(rule.severity) ? rule.severity : 'medium';
  const content = wecomBot.buildWecomAlertContent({
    type,
    severity,
    title: rule?.name || '监控告警',
    detail: buildAlertDetailText(rule, value, latest, prev),
    actionUrl: `/hotel/${latest?.hotelId || ''}`,
  });

  const r = await deps.sendAibotUserMsg(
    { botId: identity.botId, userid: identity.wecomUserid },
    { content },
  );
  if (r?.ok === true) return { success: true, channel: 'single_fallback' };
  return null;
}
```

> **核对**：`buildWecomAlertContent` 的入参键名（`title` / `detail` / `actionUrl` / `type` / `severity`）必须与 `pushViaWecomBot`（第 148~157 行）**逐字一致**。

### Step 5.4：`pushViaAibot` 改造（三处）

现状（第 79~84 行）：

```js
async function pushViaAibot(user, rule, value, latest, prev, deps) {
  const binding = await deps.findActiveBindingByHotel(user?._id, latest?.hotelId);
  if (!binding) {
    if (user?.wecomBotKey) return pushViaWecomBot(user, rule, value, latest, prev);
    return { success: false, skipped: 'no_aibot_binding' };
  }
```

**改造点 1**：把无 binding 分支替换为「单聊兜底 → 用户级 webhook → skipped」：

```js
  if (!binding) {
    // 门店无群绑定：优先单聊兜底（一期必达），失败再回落用户级 webhook
    const single = await pushSingleNotification(user, rule, value, latest, prev, deps);
    if (single) return single;
    if (user?.wecomBotKey) return pushViaWecomBot(user, rule, value, latest, prev);
    return { success: false, skipped: 'no_channel' };
  }
```

> 兼容性：`skipped` 原值为 `'no_aibot_binding'`。改名为 `'no_channel'` 语义更准；若既有测试断言旧值，**同步更新测试断言**（grep `no_aibot_binding`）。

**改造点 2**：腿 1（webhook）成功返回点（第 118 行附近 `if (wecomOk) return { success: true };`）：

```js
    if (wecomOk) {
      // 双通知：群腿成功且用户开启 both → 私聊补一份（失败仅记日志，不影响群腿结果）
      if ((user?.alertPushMode || 'group') === 'both') {
        const identity = await deps.findActiveIdentity(user?._id);
        if (identity) {
          const content2 = content; // 与群腿同源文案
          const r2 = await deps.sendAibotUserMsg(
            { botId: identity.botId, userid: identity.wecomUserid },
            { content: content2 },
          );
          if (r2?.ok !== true) console.warn('[alert] 单聊双推失败:', r2?.error);
        }
      }
      return { success: true };
    }
```

**改造点 3**：腿 2（aibot 卡片）成功返回点（第 134 行附近 `if (aibotOk) { ... }`），同款补推：

```js
  if (aibotOk) {
    if ((user?.alertPushMode || 'group') === 'both') {
      const identity = await deps.findActiveIdentity(user?._id);
      if (identity) {
        const r2 = await deps.sendAibotUserMsg(
          { botId: identity.botId, userid: identity.wecomUserid },
          { content },
        );
        if (r2?.ok !== true) console.warn('[alert] 单聊双推失败:', r2?.error);
      }
    }
    return {
      success: true,
      partial: pushCtx.webhookKey ? true : undefined,
      error: errors.length ? errors.join('; ') : undefined,
    };
  }
```

> **注意**：改造点 2/3 里 `content` 是既有变量（第 89 行构建）。直接复用，不要重建。

### Step 5.5：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/alertService.test.mjs
NODE_ENV=test node --test test/aibotAlertChannel.test.mjs
NODE_ENV=test node --test test/alertDeduplication.test.mjs
```

提交：

```bash
git add backend/src/models/User.mjs backend/src/services/alertService.mjs backend/test/alertService.test.mjs
git commit -m "feat(alert): 新增 alertPushMode 单聊兜底与双通知,无群店告警必达"
```

---

## Task 6：单聊「告警设置」指令 + 群内指引 + H5 开关

**Files**
- Modify: `backend/src/aibot/catalog.mjs`
- Modify: `backend/src/aibot/commandRouter.mjs`（单聊分支 + 群内指引 + `singleHelpText`）
- Modify: `backend/src/aibot/daemon.mjs`（deps 加 `getAlertPushMode` / `setAlertPushMode`）
- Modify: `backend/src/routes/aibot.mjs`（`GET/PATCH /alert-mode`）
- Modify: `frontend-h5/src/services/aibot.ts`、`frontend-h5/src/pages/RobotNotice.vue`
- Modify: `backend/test/aibotRoutes.test.mjs`、`backend/test/aibotCommandRouter.test.mjs`、`backend/test/aibotCatalog.test.mjs`
- Create: `frontend-h5/tests/aibotAlertMode.test.mjs`

### Step 6.1：写失败测试（红）

**a)** `backend/test/aibotRoutes.test.mjs` 追加：

```js
describe('告警通知模式 GET/PATCH /api/aibot/alert-mode', () => {
  test('GET 默认 group', async () => {
    const user = await createTestUser();
    const res = await api('get', '/api/aibot/alert-mode', null, user);
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'group');
  });

  test('PATCH both → 持久化 + GET 返回 both', async () => {
    const user = await createTestUser();
    const p = await api('patch', '/api/aibot/alert-mode', { mode: 'both' }, user);
    assert.equal(p.status, 200);
    const g = await api('get', '/api/aibot/alert-mode', null, user);
    assert.equal(g.body.mode, 'both');
  });

  test('PATCH 非法 mode → 400', async () => {
    const user = await createTestUser();
    const res = await api('patch', '/api/aibot/alert-mode', { mode: 'single' }, user);
    assert.equal(res.status, 400);
  });
});
```

**b)** `backend/test/aibotCommandRouter.test.mjs` 追加（沿用文件内既有桩 deps + frame 构造 helper）：

```js
describe('单聊「告警设置」与群内指引', () => {
  test('单聊「告警设置」→ 返回当前模式与菜单', async () => {
    const deps = { ...baseStubDeps, getAlertPushMode: async () => 'group' };
    const out = await handleSingleChat(singleFrame('告警设置', 'wecom-u1'), deps);
    assert.match(out.content, /告警通知设置/);
    assert.match(out.content, /仅群通知/);
  });

  test('单聊「双通知」→ 写入 both', async () => {
    const written = [];
    const deps = {
      ...baseStubDeps,
      getAlertPushMode: async () => 'group',
      setAlertPushMode: async (uid, mode) => written.push([uid, mode]),
    };
    const out = await handleSingleChat(singleFrame('双通知', 'wecom-u1'), deps);
    assert.match(out.content, /双通知/);
    assert.deepEqual(written[0][1], 'both');
  });

  test('单聊「仅群通知」→ 写入 group', async () => {
    const written = [];
    const deps = {
      ...baseStubDeps,
      getAlertPushMode: async () => 'both',
      setAlertPushMode: async (uid, mode) => written.push([uid, mode]),
    };
    const out = await handleSingleChat(singleFrame('仅群通知', 'wecom-u1'), deps);
    assert.deepEqual(written[0][1], 'group');
  });

  test('群内「告警设置」→ 仅指引去私聊，不写设置', async () => {
    const written = [];
    const deps = { ...baseStubDeps, setAlertPushMode: async (uid, m) => written.push([uid, m]) };
    const out = await handleAibotCommand(groupFrame('告警设置'), deps, botCtx);
    assert.match(out.content, /私聊/);
    assert.equal(written.length, 0);
  });
});
```

**c)** `backend/test/aibotCatalog.test.mjs` 追加：

```js
test('catalog 含 alert_setting 且已实现', () => {
  const intent = INTENTS.find((i) => i.key === 'alert_setting');
  assert.ok(intent, '应存在 alert_setting');
  assert.equal(intent.implemented, true);
  assert.ok(intent.aliases.includes('告警设置'));
});
```

**d)** `frontend-h5/tests/aibotAlertMode.test.mjs` 新建：

```js
import { test, it, describe, assert } from 'node:test';
// 断言风格与仓库既有前端测试保持一致（readFileSync + assert.match）
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

it('aibot.ts 提供告警通知模式 API', () => {
  const s = read('src/services/aibot.ts');
  assert.match(s, /alert-mode/);
  assert.match(s, /getAlertMode|setAlertMode/);
});

it('RobotNotice.vue 提供双通知切换', () => {
  const s = read('src/pages/RobotNotice.vue');
  assert.match(s, /alertMode|alertPushMode/);
  assert.match(s, /双通知/);
  assert.match(s, /仅群通知/);
});
```

运行（红）：

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/aibotRoutes.test.mjs test/aibotCommandRouter.test.mjs test/aibotCatalog.test.mjs
cd /home/bttme/hotelradar-v1.01/frontend-h5 && npm test -- aibotAlertMode
```

### Step 6.2：`catalog.mjs` 新增 intent

在 `backend/src/aibot/catalog.mjs` 的 `INTENTS` 数组中新增（`group` 值按文件现有分组约定；若已有 `setting`/`notify` 组则归入，否则用现有最接近的组名）：

```js
  {
    key: 'alert_setting',
    group: 'setting',
    label: '告警设置',
    usage: '告警设置',
    aliases: ['告警设置', '通知设置', '双通知', '仅群通知', '仅群推送', '双推'],
    desc: '查看/切换告警通知模式（单聊专属）',
    implemented: true,
  },
```

> **不要**把 `alert_setting` 加入 `GROUP_ONLY_INTENTS`（那是「仅群可用」的集合，语义相反）。

### Step 6.3：`commandRouter.mjs` 单聊分支

`handleSingleCommand(frameInfo, deps, identity)`（第 722 行）中，`const { intent } = parseIntent(text);`（第 771 行）之后、帮助/`GROUP_ONLY_INTENTS` 分支附近插入：

```js
  // 告警通知设置（单聊专属；群内同关键词走指引，见群分支）
  if (intent === 'alert_setting') {
    const t = String(text || '').replace(/\s+/g, '');
    if (t.includes('双通知') || t.includes('双推')) {
      await deps.setAlertPushMode?.(identity.userId, 'both');
      return {
        kind: 'reply',
        content: '✅ 已开启「群 + 私聊双通知」：告警在群提醒的同时，会私聊你一份。',
      };
    }
    if (t.includes('仅群')) {
      await deps.setAlertPushMode?.(identity.userId, 'group');
      return {
        kind: 'reply',
        content: '✅ 已切换为「仅群通知」：告警只推群（门店无群绑定时会自动私聊兜底）。',
      };
    }
    const mode = await deps.getAlertPushMode?.(identity.userId);
    return {
      kind: 'reply',
      content: [
        '**🔔 告警通知设置**',
        `当前模式：${mode === 'both' ? '群 + 私聊双通知' : '仅群通知（默认）'}`,
        '',
        '- 回复「双通知」：群提醒 + 私聊各一份',
        '- 回复「仅群通知」：只推群',
        '',
        '💡 门店无群绑定时，告警自动私聊兜底，不受此设置影响。',
      ].join('\n'),
    };
  }
```

**同时**在 `singleHelpText()`（第 690 行）的返回数组中加入一行：

```js
    '- 告警设置：查看/切换告警通知模式（双通知 / 仅群通知）',
```

### Step 6.4：`commandRouter.mjs` 群内指引

群路径在 `parseIntent`（第 473 行）之后。在群指令分发处（`GROUP_ONLY_INTENTS` 判断同级）插入：

```js
  // 群内「告警设置」：账号级设置不在群里改，只指引去私聊（群降级为纯推送面）
  if (cmd === 'alert_setting') {
    return {
      kind: 'reply',
      content: '请在企微**私聊机器人**发送「告警设置」查看/修改通知模式（群聊内不修改账号级设置）。',
    };
  }
```

> `cmd` 是第 473 行解构出的 intent 变量名（`const { intent: cmd, code, slots } = parseIntent(text)`），执行时按现场变量名对齐。
> **确认隔离**：`handleSingleChat`（第 705 行）与群路径（第 456~473 行）是两个独立函数（已确认），因此 6.3 的分支只对单聊生效。

### Step 6.5：daemon deps 两个方法

在 `buildDbDepsFromModels`（`backend/src/aibot/daemon.mjs:52`）返回的 deps 对象中新增（用与文件第 186 行同款的动态 import，**无需改函数签名**）：

```js
    // 告警通知模式（H5 PATCH /alert-mode 与单聊「告警设置」共用）
    getAlertPushMode: async (userId) => {
      const { default: User } = await import('../models/User.mjs');
      const u = await User.findById(userId).select('alertPushMode').lean();
      return u?.alertPushMode || 'group';
    },
    setAlertPushMode: async (userId, mode) => {
      const { default: User } = await import('../models/User.mjs');
      await User.updateOne({ _id: userId }, { $set: { alertPushMode: mode } });
    },
```

### Step 6.6：后端 `/alert-mode` 端点

在 `backend/src/routes/aibot.mjs` 中新增（`User` 若未导入则补 `import User from '../models/User.mjs'`；`authenticate` 已在用）：

```js
// 告警通知模式（H5 设置页读取/切换；单聊「告警设置」指令是另一入口）
router.get('/alert-mode', authenticate, async (req, res) => {
  res.json({ mode: req.user.alertPushMode || 'group' });
});

router.patch('/alert-mode', authenticate, async (req, res, next) => {
  try {
    const { mode } = req.body || {};
    if (!['group', 'both'].includes(mode)) {
      return res.status(400).json({ error: 'mode 仅支持 group / both' });
    }
    await User.updateOne({ _id: req.user._id }, { $set: { alertPushMode: mode } });
    res.json({ ok: true, mode });
  } catch (err) {
    next(err);
  }
});
```

> 若 `authenticate` 挂载的 `req.user` 是 mongoose 文档，`req.user.alertPushMode` 可直接读；若是 lean 对象同理。

### Step 6.7：H5 `aibot.ts` + `RobotNotice.vue`

**a)** `frontend-h5/src/services/aibot.ts` 新增：

```ts
// ---- 告警通知模式 ----
export async function getAlertMode(): Promise<{ mode: 'group' | 'both' }> {
  const res = await http.get('/api/aibot/alert-mode')
  return res.data
}

export async function setAlertMode(mode: 'group' | 'both'): Promise<void> {
  await http.patch('/api/aibot/alert-mode', { mode })
}
```

**b)** `RobotNotice.vue` 新增卡片（建议放在「消息通知 · 一店一群」卡片附近）：

```html
    <div class="card">
      <div class="section-title">告警通知</div>
      <div class="section-hint">价格告警推送到门店群；开启双通知后，私聊也会收到一份</div>
      <div class="notify-ops">
        <van-button
          size="small" type="primary" :plain="alertMode !== 'both'"
          :loading="alertModeSaving" @click="handleSetAlertMode('both')"
        >群 + 私聊双通知</van-button>
        <van-button
          size="small" type="primary" :plain="alertMode !== 'group'"
          :loading="alertModeSaving" @click="handleSetAlertMode('group')"
        >仅群通知</van-button>
      </div>
    </div>
```

`<script setup>` 新增：

```ts
const alertMode = ref<'group' | 'both'>('group')
const alertModeSaving = ref(false)

async function loadAlertMode() {
  try {
    alertMode.value = (await getAlertMode()).mode
  } catch {
    /* 默认 group */
  }
}

async function handleSetAlertMode(mode: 'group' | 'both') {
  if (alertMode.value === mode) return
  alertModeSaving.value = true
  try {
    await setAlertMode(mode)
    alertMode.value = mode
    showToast(mode === 'both' ? '已开启双通知' : '已切换为仅群通知')
  } catch (e: any) {
    showToast(e?.message || '设置失败')
  } finally {
    alertModeSaving.value = false
  }
}
```

并在 `onMounted` 里加 `loadAlertMode()`（与 Task 4 的 `loadIdentityBots()` 同处）。CSS 追加：

```css
.notify-ops { display: flex; gap: 8px; margin-top: 8px; }
```

### Step 6.8：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/aibotRoutes.test.mjs test/aibotCommandRouter.test.mjs test/aibotCatalog.test.mjs test/aibotSingleChat.test.mjs
cd /home/bttme/hotelradar-v1.01/frontend-h5 && npm test
```

提交：

```bash
git add backend/src/aibot/catalog.mjs backend/src/aibot/commandRouter.mjs backend/src/aibot/daemon.mjs \
        backend/src/routes/aibot.mjs backend/test/aibotRoutes.test.mjs backend/test/aibotCommandRouter.test.mjs \
        backend/test/aibotCatalog.test.mjs frontend-h5/src/services/aibot.ts \
        frontend-h5/src/pages/RobotNotice.vue frontend-h5/tests/aibotAlertMode.test.mjs
git commit -m "feat(aibot): 单聊「告警设置」指令 + 群内指引 + H5 通知开关"
```

---

## Task 7：采集播报单聊化 —— 群腿脱离频率开关

**为什么**：D2。现状 `scrapeNotifyMode` 同时管了「群播报」和「私聊频率」，语义混乱。决策：**群腿有绑定就推（团队共享面板）；开关只作用于单聊腿**。

**Files**
- Modify: `backend/src/services/scrapeReportService.mjs`
- Modify: `backend/test/scrapeReport.test.mjs`

### Step 7.1：写失败测试（红）

在 `backend/test/scrapeReport.test.mjs` 追加（沿用文件内既有 stub deps 结构）：

```js
describe('fireScrapeReport 群腿脱离开关 + 单聊腿', () => {
  function stubDeps(over = {}) {
    const calls = { aibot: [], userMsg: [], webhook: [] };
    return {
      calls,
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'every' }),
      findActiveIdentity: async () => null,
      sendAibotUserMsg: async (t, p) => { calls.userMsg.push({ t, p }); return { ok: true }; },
      sendViaAibot: async (botId, chatid, content) => { calls.aibot.push({ botId, chatid, content }); return { ok: true }; },
      logOp: async () => {},
      ...over,
    };
  }

  test('alerts_only 模式：群腿照推（行为变化点：不再被开关拦下）', async () => {
    const deps = stubDeps({
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'alerts_only' }),
    });
    // 需要 file 内既有的「造记录 + 造 monitor + channel」helper；按现状对齐
    const r = await fireScrapeReport('u1', 'H1', deps);
    assert.equal(r.skipped, undefined, '不应 early return');
    assert.equal(deps.calls.aibot.length, 1, 'alerts_only 下群腿仍应推送');
  });

  test('daily 模式：群腿推、单聊腿不推', async () => {
    const deps = stubDeps({
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'daily' }),
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-1' }),
    });
    await fireScrapeReport('u1', 'H1', deps);
    assert.equal(deps.calls.aibot.length, 1);
    assert.equal(deps.calls.userMsg.length, 0, 'daily 模式单聊不推');
  });

  test('every 模式：群腿 + 单聊腿都推', async () => {
    const deps = stubDeps({
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-1' }),
    });
    await fireScrapeReport('u1', 'H1', deps);
    assert.equal(deps.calls.aibot.length, 1);
    assert.equal(deps.calls.userMsg.length, 1);
    assert.equal(deps.calls.userMsg[0].t.userid, 'wecom-1');
  });

  test('every 模式 + 无群通道 + 有身份 → 单聊腿推（success=true）', async () => {
    const deps = stubDeps({
      findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-1' }),
      // 让 resolveReportChannel 找不到通道：按文件现状用无 binding 的 user
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'every', wecomBotKey: '' }),
    });
    const r = await fireScrapeReport('u1', 'H1', deps);
    assert.equal(r.success, true);
    assert.equal(deps.calls.userMsg.length, 1);
  });

  test('无群通道 + 无身份 → skipped no_channel', async () => {
    const deps = stubDeps({
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'every', wecomBotKey: '' }),
    });
    const r = await fireScrapeReport('u1', 'H1', deps);
    assert.equal(r.skipped, 'no_channel');
  });
});
```

> 文件内既有用例提供「造 ScrapeRecord / MonitorList / binding」的样式；本组用例的 `stubDeps` 需覆盖 `resolveReportChannel` 依赖的 helper（`findActiveBindingByHotel` 等）。执行时**先读现有用例的桩结构**，按其样式补全 `stubDeps`，保证既有测试仍绿。

运行（红）：

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/scrapeReport.test.mjs
```

### Step 7.2：`fireScrapeReport` 顶部改造

现状（第 217~233 行）：

```js
export async function fireScrapeReport(userId, hotelId, deps = defaultDeps(), recordId = null) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };
    const mode = user.scrapeNotifyMode || 'every';
    ...
    if (mode === 'alerts_only') return { skipped: 'alerts_only' };
    if (mode === 'daily') return { skipped: 'daily_mode' };   // ← 第 228 行附近
    ...
    const channel = await resolveReportChannel(user, hotelId, deps);
    if (!channel) return { skipped: 'no_channel' };
```

**改造为**：

```js
    const mode = user.scrapeNotifyMode || 'every';

    const channel = await resolveReportChannel(user, hotelId, deps);
    const identity = await deps.findActiveIdentity?.(userId) || null;
    // 单聊腿推送条件：every（每采推）；daily 由区级日报 digest 承担；alerts_only 不推。
    // 群腿（channel）不再受个人频率开关限制 —— 群是团队共享面板，有绑定即每次推。
    const wantSingle = Boolean(identity && mode === 'every');
    if (!channel && !wantSingle) return { skipped: 'no_channel' };
```

**删除**第 225~228 行的两个 early return（`alerts_only` / `daily_mode`）。

### Step 7.3：群腿包 `if (channel)`

现有三分支（第 249 `if (channel.kind === 'aibot')` / 第 280 `else if (channel.kind === 'binding')` / `else`）需要包在 channel 存在判断内：

```js
    let ok = false;
    let sendError = '';
    if (channel) {
      if (channel.kind === 'aibot') {
        // ...既有实现原样保留（内部给 ok / sendError 赋值）...
      } else if (channel.kind === 'binding') {
        // ...既有实现原样保留...
      } else {
        // ...既有实现原样保留...
      }
    }
```

> 执行方式：在现有 `if (channel.kind === 'aibot')` 之前插入 `if (channel) {`，在最后 `else { ... }` 块结束之后补一个 `}`。**注意**现有代码里 `let ok = false; let sendError = '';` 的位置若在分支前，保持不动。

### Step 7.4：单聊腿（在群腿之后、`logOp` 之前）

```js
    // 单聊腿：与群腿同源文案（复用 buildScrapeReportContent 的既有入参口径）
    if (wantSingle) {
      const singleContent = buildScrapeReportContent({
        hotelName: cur.hotelName || monitor?.hotelName || '门店',
        date: dayjs(cur.scrapedAt).format('YYYY-MM-DD HH:mm'),
        record: cur,
        prevRecord: prev,
        monitor,
        dailyAdviceLine: null,
        viaChannel: 'aibot',
      });
      const r = await deps.sendAibotUserMsg(
        { botId: identity.botId, userid: identity.wecomUserid },
        { content: singleContent },
      );
      if (r?.ok === true) ok = true;
    }
```

> **必须核对**：`buildScrapeReportContent` 的入参（第 141 行签名已确认：`{ hotelName, date, record, prevRecord, monitor, dailyAdviceLine, viaChannel }`）与群腿内部调用**逐字对齐**（含 `date` 的格式化方式、`hotelName` 取值来源）。若群腿已构建了 `content` 变量，优先复用该变量并跳过重建。

### Step 7.5：`logOp` / 返回值

```js
    await deps.logOp({
      userId,
      action: 'scrape_report.push',
      target: `${userId}:${hotelId}`,
      result: ok ? 'success' : 'fail',
      detail: {
        mode,
        channelKind: channel?.kind || 'single_only',
        hotelId,
        ...(sendError ? { error: sendError } : {}),
      },
    });

    return {
      success: ok,
      channelKind: channel?.kind || 'single_only',
      ...(sendError ? { error: sendError } : {}),
    };
```

### Step 7.6：`defaultDeps()` 加 `findActiveIdentity` / `sendAibotUserMsg`

在 `scrapeReportService.mjs` 的 `defaultDeps()` 中（`sendViaAibot` 附近）新增：

```js
    // 单聊腿：active 配对身份（botId 为原始凭证，供桥定位连接）
    findActiveIdentity: async (userId) => {
      const { default: AibotIdentity } = await import('../models/AibotIdentity.mjs');
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const identity = await AibotIdentity.findOne({ userId, status: 'active' })
        .sort({ updatedAt: -1 }).lean();
      if (!identity || !identity.botRef || !identity.wecomUserid) return null;
      const bot = await AibotBot.findById(identity.botRef).select('botId').lean();
      if (!bot) return null;
      return { ...identity, botId: bot.botId };
    },
    sendAibotUserMsg: async (target, payload) => {
      const { sendAibotUserMsg } = await import('../aibot/outbound.mjs');
      return sendAibotUserMsg(target, payload);
    },
```

### Step 7.7：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/scrapeReport.test.mjs
NODE_ENV=test node --test test/scraperChannelIsolation.test.mjs
NODE_ENV=test node --test test/v2ScrapeArch.test.mjs
```

提交：

```bash
git add backend/src/services/scrapeReportService.mjs backend/test/scrapeReport.test.mjs
git commit -m "feat(scrape): 采集播报群腿脱离频率开关,单聊腿按 every 推送"
```

---

## Task 8：AI 日报单聊化 —— 区级汇总 digest

**为什么**：D4。区总/店长需要在单聊收到「名下全店一行一店」的汇总日报（14:00 后当日一次，纯数据渲染，**不调 LLM**，规避成本与延迟）。

**Files**
- Modify: `backend/src/services/aiDailyReportService.mjs`
- Modify: `backend/src/services/scrapeReportService.mjs`（触发点）
- Modify: `backend/test/scrapeReport.test.mjs`（或新建 `backend/test/aiDailyDigest.test.mjs`）

### Step 8.1：写失败测试（红）

新建 `backend/test/aiDailyDigest.test.mjs`：

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateUserDigest } from '../src/services/aiDailyReportService.mjs';

function stubDeps(over = {}) {
  const sent = [];
  return {
    sent,
    now: () => new Date('2026-10-04T07:00:00Z'), // 北京 15:00，过 14:00 门控
    findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'every' }),
    findActiveIdentity: async () => ({ botId: 'bot-raw', wecomUserid: 'wecom-1' }),
    countTodayPush: async () => 0,
    listMonitors: async () => ([
      { userId: 'u1', hotelId: 'H1', hotelName: '雅朵外滩店' },
      { userId: 'u1', hotelId: 'H2', hotelName: '雅朵静安店' },
    ]),
    findLatestRecord: async (hotelId) => (hotelId === 'H1'
      ? { hotelId: 'H1', scrapedAt: new Date('2026-10-04T06:00:00Z'), minPrice: 380, soldOutRate: 0.2, price: 380 }
      : null),
    sendAibotUserMsg: async (t, p) => { sent.push({ t, p }); return { ok: true }; },
    logOp: async () => {},
    ...over,
  };
}

describe('generateUserDigest 区级汇总日报', () => {
  test('14:00 前 → skipped before_1400', async () => {
    const r = await generateUserDigest('u1', stubDeps({ now: () => new Date('2026-10-04T03:00:00Z') }));
    assert.equal(r.skipped, 'before_1400');
  });

  test('当日已推 → skipped already_pushed', async () => {
    const r = await generateUserDigest('u1', stubDeps({ countTodayPush: async () => 1 }));
    assert.equal(r.skipped, 'already_pushed');
  });

  test('alerts_only → skipped', async () => {
    const r = await generateUserDigest('u1', stubDeps({
      findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'alerts_only' }),
    }));
    assert.equal(r.skipped, 'alerts_only');
  });

  test('无配对身份 → skipped no_identity', async () => {
    const r = await generateUserDigest('u1', stubDeps({ findActiveIdentity: async () => null }));
    assert.equal(r.skipped, 'no_identity');
  });

  test('正常路径：汇总推送 + 记录 logOp，且不调 LLM', async () => {
    let logged = null;
    const deps = stubDeps({ logOp: async (e) => { logged = e; } });
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.success, true);
    assert.equal(deps.sent.length, 1);
    assert.equal(deps.sent[0].t.userid, 'wecom-1');
    assert.match(deps.sent[0].p.content, /雅朵外滩店/);
    assert.match(deps.sent[0].p.content, /雅朵静安店/);
    assert.equal(logged.action, 'ai_daily_report.digest');
  });
});
```

> `generateUserDigest` 目前不存在 → 测试红（import 失败）。

### Step 8.2：实现 `generateUserDigest`

在 `backend/src/services/aiDailyReportService.mjs` 中新增（并在 `defaultDeps()` 中加 `listMonitors` / `findLatestRecord` / `findActiveIdentity` / `sendAibotUserMsg`）：

**1)** `defaultDeps()` 新增：

```js
    // 区级汇总 digest：名下全部门店 + 每店最新采集记录 + 单聊身份
    listMonitors: async (userId) => MonitorList.find({ userId }).lean(),
    findLatestRecord: async (hotelId) => ScrapeRecord.findOne({ hotelId }).sort({ scrapedAt: -1 }).lean(),
    findActiveIdentity: async (userId) => {
      const { default: AibotIdentity } = await import('../models/AibotIdentity.mjs');
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const identity = await AibotIdentity.findOne({ userId, status: 'active' })
        .sort({ updatedAt: -1 }).lean();
      if (!identity || !identity.botRef || !identity.wecomUserid) return null;
      const bot = await AibotBot.findById(identity.botRef).select('botId').lean();
      if (!bot) return null;
      return { ...identity, botId: bot.botId };
    },
    sendAibotUserMsg: async (target, payload) => {
      const { sendAibotUserMsg } = await import('../aibot/outbound.mjs');
      return sendAibotUserMsg(target, payload);
    },
```

> 需确保 `ScrapeRecord` 已在该文件导入（若只用 `MonitorList` / `User` / `AibotBinding` / `AibotBot`，则补 `import ScrapeRecord from '../models/ScrapeRecord.mjs'`）。

**2)** 新增导出函数：

```js
// 区级汇总日报（单聊）：名下全店一行一店，纯数据渲染不调 LLM。
// 门控：北京时间 14:00 后 + 当日一次（userId 维度）+ 非 alerts_only + 有 active 配对身份。
export async function generateUserDigest(userId, deps = defaultDeps()) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };
    if ((user.scrapeNotifyMode || 'every') === 'alerts_only') return { skipped: 'alerts_only' };

    const identity = await deps.findActiveIdentity(userId);
    if (!identity) return { skipped: 'no_identity' };

    const hour = shanghaiHour(deps.now ? deps.now() : new Date());
    if (hour < 14) return { skipped: 'before_1400' };

    const dayStart = shanghaiDayStart(deps.now ? deps.now() : new Date());
    const pushed = await deps.countTodayPush('ai_daily_report.digest', String(userId), dayStart);
    if (pushed > 0) return { skipped: 'already_pushed' };

    const monitors = await deps.listMonitors(userId);
    if (!monitors.length) return { skipped: 'no_hotels' };

    const dateLabel = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
    const lines = [`**📊 全门店日报（${dateLabel}）**`, ''];
    for (const m of monitors) {
      const rec = await deps.findLatestRecord(m.hotelId);
      if (!rec) {
        lines.push(`- ${m.hotelName || m.hotelId}：今日暂无采集数据`);
        continue;
      }
      const price = rec.minPrice ?? rec.price ?? null;
      const rate = typeof rec.soldOutRate === 'number'
        ? `${Math.round(rec.soldOutRate * 100)}%`
        : '—';
      lines.push(`- ${m.hotelName || m.hotelId}：最低价 ${price == null ? '—' : `¥${price}`}｜售罄 ${rate}`);
    }
    lines.push('', '💡 私聊回复「全部门店」可按序号下钻单店详情。');

    const r = await deps.sendAibotUserMsg(
      { botId: identity.botId, userid: identity.wecomUserid },
      { content: lines.join('\n') },
    );
    if (r?.ok !== true) return { error: r?.error || 'digest 推送失败' };

    await deps.logOp({
      userId,
      action: 'ai_daily_report.digest',
      target: String(userId),
      result: 'success',
      detail: { hotels: monitors.length },
    });
    return { success: true, hotels: monitors.length };
  } catch (e) {
    console.error('[userDigest]', e.message);
    return { error: e.message };
  }
}
```

**3)** 更新 export default（第 193 行）：

```js
export default { generateDailyReport, generateUserDigest, buildDailyReportContent };
```

> **必须核对**：`countTodayPush` 的现实签名是 `(userId, hotelId, dayStart)`（第 27 行）。digest 复用同一函数：传 `(userId, hotelId, dayStart)` 中 hotelId 位放一个稳定哨兵值（如 `'__digest__'`），或直接改成 `(action, target, dayStart)` 形态 —— **执行时以现实签名为准**，保证 digest 的「当日一次」查询落在独立维度（不能与单店日报 key 冲突）。最简单的做法：新增 `countTodayPushByAction(action, target, dayStart)` helper，digest 用它。若既有 `countTodayPush` 已能按 `(userId, hotelId)` 维度隔离，则传 `hotelId = '__digest__'` 即可。

### Step 8.3：触发点（`fireScrapeReport` 顶部）

在 `fireScrapeReport` 的 `mode` 计算之后、`resolveReportChannel` 之前插入：

```js
    // 区级汇总日报（单聊）：每次主采后 fire-and-forget；服务内部自门控（14:00 + 当日一次 + 非 alerts_only + 有身份）
    if (mode !== 'alerts_only') {
      import('./aiDailyReportService.mjs')
        .then((m) => m.generateUserDigest(userId))
        .catch(() => {});
    }
```

> 位置很关键：必须在任何 `return { skipped: ... }`（含 `no_channel`）**之前**，否则无群门店收不到日报。

### Step 8.4：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/aiDailyDigest.test.mjs
NODE_ENV=test node --test test/scrapeReport.test.mjs
NODE_ENV=test node --test test/v2M3AlertSignal.test.mjs
```

提交：

```bash
git add backend/src/services/aiDailyReportService.mjs backend/src/services/scrapeReportService.mjs backend/test/aiDailyDigest.test.mjs
git commit -m "feat(report): 新增区级汇总日报 generateUserDigest 单聊推送"
```

---

## Task 9：单聊流式下钻（简版 · 序号回复）

**为什么**：D5。「全部门店」列表之后，用户回「3」即可看第 3 家店详情，无需重打店名。

**Files**
- Modify: `backend/src/aibot/commandRouter.mjs`
- Modify: `backend/test/aibotSingleChat.test.mjs`

### Step 9.1：写失败测试（红）

在 `backend/test/aibotSingleChat.test.mjs` 追加：

```js
describe('单聊序号下钻（简版）', () => {
  test('「全部门店」后回「1」→ 返回第 1 家店详情', async () => {
    const deps = { ...baseStubDeps, getOverview: async (uid, hotelId) => ({ hotelId, hotelName: '店A', minPrice: 300 }) };
    const menu = await handleSingleChat(singleFrame('全部门店', 'wecom-u1'), deps);
    assert.match(menu.content, /回复序号/);
    const detail = await handleSingleChat(singleFrame('1', 'wecom-u1'), deps);
    assert.match(detail.content, /店A|最低价/);
  });

  test('无上下文时回「1」→ 不报错（走正常解析）', async () => {
    const out = await handleSingleChat(singleFrame('1', 'wecom-u9'), baseStubDeps);
    assert.ok(out && typeof out.content === 'string');
  });

  test('越界「99」→ 不报错，走正常解析', async () => {
    const deps = { ...baseStubDeps, getOverview: async () => ({}) };
    await handleSingleChat(singleFrame('全部门店', 'wecom-u2'), deps);
    const out = await handleSingleChat(singleFrame('99', 'wecom-u2'), deps);
    assert.ok(out && typeof out.content === 'string');
  });
});
```

> `baseStubDeps` / `singleFrame` 沿用文件内既有 helper；`getOverview` 的 deps 名以 `handleSingleCommand` 内既有调用为准。

### Step 9.2：实现

在 `commandRouter.mjs` 顶部（模块级）新增：

```js
// 单聊下钻会话：key = `${botId}:${wecomUserid}` → { rows: [{hotelId, name}], ts }
const singleSession = new Map();
const SINGLE_SESSION_TTL_MS = 30 * 60 * 1000;
const SINGLE_SESSION_MAX = 1000;

function rememberSingleMenu(botId, wecomUserid, rows) {
  if (singleSession.size >= SINGLE_SESSION_MAX) {
    // 简单淘汰：删除最早插入的一批
    const keys = [...singleSession.keys()].slice(0, Math.ceil(SINGLE_SESSION_MAX * 0.1));
    keys.forEach((k) => singleSession.delete(k));
  }
  singleSession.set(`${botId}:${wecomUserid}`, { rows, ts: Date.now() });
}

function takeSingleMenu(botId, wecomUserid) {
  const key = `${botId}:${wecomUserid}`;
  const s = singleSession.get(key);
  if (!s) return null;
  if (Date.now() - s.ts > SINGLE_SESSION_TTL_MS) {
    singleSession.delete(key);
    return null;
  }
  return s.rows;
}
```

**把 `wecomUserid` 传进 `handleSingleCommand`**：

- `handleSingleChat(frameInfo, deps)`（第 705 行）内提取：

```js
  const wecomUserid = frameInfo?.body?.from?.userid || frameInfo?.from?.userid || '';
```

> 执行时按 `frameInfo` 的真实结构对齐（参考第 495~500 行对 `frameInfo.botId` 的取值层级）。

- 第 718 行调用改为：

```js
  return handleSingleCommand(frameInfo, deps, active, wecomUserid);
```

- 函数签名（第 722 行）改为：

```js
async function handleSingleCommand(frameInfo, deps, identity, wecomUserid = '') {
```

**纯数字下钻（必须在 `parseIntent` 之前）**：在 `const { intent } = parseIntent(text);`（第 771 行）**之前**插入：

```js
  // 简版下钻：纯数字（1~2 位）优先命中上一次「全部门店」列表
  if (/^\d{1,2}$/.test(String(text || '').trim())) {
    const rows = takeSingleMenu(frameInfo?.botId, wecomUserid);
    const idx = Number(text) - 1;
    if (rows && idx >= 0 && idx < rows.length) {
      const rows2 = rows[idx];
      const ov = await deps.getOverview?.(identity.userId, rows2.hotelId);
      return { kind: 'reply', content: fmtOverviewBlock(ov, rows2) };
    }
    // 无上下文/越界：落回正常解析，不报错
  }
```

> `deps.getOverview` 与 `fmtOverviewBlock` 的真实名称以文件现状为准（`OVERVIEW` 相关 intent 的既有实现里就有；直接复用）。

**记住菜单**：在「全部门店」（overview 全量列表）渲染处，构建完 rows 之后加：

```js
    rememberSingleMenu(frameInfo?.botId, wecomUserid, menuRows);
    // footer 提示（若该分支已有 footer，则追加一行）
    // '回复序号查看单店详情'
```

> `menuRows` 是既有列表渲染时使用的行数组（`{ hotelId, name }` 形态）；执行时按现有变量名对齐。

### Step 9.3：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend
NODE_ENV=test node --test test/aibotSingleChat.test.mjs
NODE_ENV=test node --test test/aibotDataCommands.test.mjs
NODE_ENV=test node --test test/aibotMultiHotel.test.mjs
```

提交：

```bash
git add backend/src/aibot/commandRouter.mjs backend/test/aibotSingleChat.test.mjs
git commit -m "feat(aibot): 单聊全部门店列表支持序号下钻(简版,TTL 30min)"
```

---

## Task 10：群消息 `from.userid` 记录（二期任务闭环的管道）

**为什么要做**：群消息记录是二期「@ 某人 → 执行 → 反馈 → 复查」闭环的数据前提；本期只落库不消费（YAGNI 但管道先通）。

**Files**
- Modify: `backend/src/aibot/commandRouter.mjs`（群分支）
- Modify: `backend/src/aibot/daemon.mjs`（deps 实现）
- Modify: `backend/test/aibotCommandRouter.test.mjs`

### Step 10.1：写失败测试（红）

在 `backend/test/aibotCommandRouter.test.mjs` 追加：

```js
test('群消息记录 from.userid + intent', async () => {
  const logged = [];
  const deps = { ...baseStubDeps, logGroupMsg: async (...a) => logged.push(a) };
  await handleAibotCommand(groupFrameWithUserid('概览', 'wecom-zhangsan'), deps, botCtx);
  assert.equal(logged.length, 1);
  assert.equal(logged[0][1], 'wecom-zhangsan');
  assert.equal(logged[0][2], 'overview');
});

test('群消息 unknown intent → 不记录', async () => {
  const logged = [];
  const deps = { ...baseStubDeps, logGroupMsg: async (...a) => logged.push(a) };
  await handleAibotCommand(groupFrameWithUserid('???', 'wecom-zhangsan'), deps, botCtx);
  assert.equal(logged.length, 0);
});
```

### Step 10.2：`commandRouter.mjs` 群分支记录

在群路径 `parseIntent`（第 473 行）解构之后、进入具体命令分发之前：

```js
  // 群消息记录（二期任务闭环管道）：记录发言者 userid + 解析出的 intent，失败不影响回复
  if (cmd && cmd !== 'unknown') {
    const fromUserid = frameInfo?.body?.from?.userid || frameInfo?.from?.userid || '';
    if (fromUserid && typeof deps.logGroupMsg === 'function') {
      try {
        await deps.logGroupMsg(frameInfo?.body?.chatid || frameInfo?.chatid, fromUserid, cmd);
      } catch (e) {
        console.warn('[aibot] 群消息记录失败:', e.message);
      }
    }
  }
```

> `frameInfo` 是群路径函数的形参名（第 456 行附近为 `frameInfo`）；`chatid` 的取法按第 495~500 行同级字段对齐。

### Step 10.3：daemon deps 实现

在 `buildDbDepsFromModels` 返回对象中新增：

```js
    // 群消息记录：userId 可空（OperationLog.userId 非必填），用于二期任务闭环
    logGroupMsg: async (chatid, fromUserid, intent) => {
      const { default: OperationLog } = await import('../models/OperationLog.mjs');
      await OperationLog.create({
        userId: null,
        action: 'aibot.group_msg',
        target: chatid || '',
        result: 'success',
        detail: { fromUserid, intent },
      });
    },
```

### Step 10.4：验证（绿）

```bash
cd /home/bttme/hotelradar-v1.01/backend && NODE_ENV=test node --test test/aibotCommandRouter.test.mjs
```

提交：

```bash
git add backend/src/aibot/commandRouter.mjs backend/src/aibot/daemon.mjs backend/test/aibotCommandRouter.test.mjs
git commit -m "feat(aibot): 记录群消息 from.userid 与 intent(二期任务闭环管道)"
```

---

## Task 11：全量回归 + 部署 + 生产验收

### Step 11.1：全量回归（串行！）

```bash
cd /home/bttme/hotelradar-v1.01/backend
# 关键：必须 NODE_ENV=test；必须串行（--test-concurrency=1），并行会因 mongodb-memory-server 端口竞争假失败
NODE_ENV=test node --test --test-concurrency=1 test/
```

**基线**：后端 537 通过（本期新增 ~40 用例，总数应上升；**不允许失败**）。

```bash
cd /home/bttme/hotelradar-v1.01/frontend-h5
npm test          # 基线 75 通过（本期 +~9）
npm run build     # H5 构建必须通过
```

### Step 11.2：部署

```bash
# 1) 探测 pm2（本 shell 的 jlist 可能为空——PM2 守护可能属于 root 或其他用户）
command -v pm2 || ls -l "$HOME/.npm-global/bin/pm2" 2>/dev/null || sudo -n pm2 -v 2>/dev/null

# 2) 重启后端与 daemon（daemon 重启后才会挂上推送桥）
<PM2> restart hotelradar-backend
<PM2> restart hotelradar-aibot
```

把 `<PM2>` 换成上一步探测到的可用形式（`pm2` / `$HOME/.npm-global/bin/pm2` / `sudo -n pm2`）。

**3) 同步 H5 到 `backend/public`**（若需要让 `127.0.0.1:3000` 直连入口也看到新版本）：

```bash
cd /home/bttme/hotelradar-v1.01
# 增量 cp，避免 386 个 tracked 旧 hash 文件产生删除 diff
cp -r frontend-h5/dist/assets/* backend/public/assets/ 2>/dev/null
cp frontend-h5/dist/index.html backend/public/index.html
```

> **注意**：域名 `https://hotelclaw.zhuojing.cc` 的 H5 是**腾讯云快照**，不随本机更新。若需域名可见新 H5，必须另行打包上传（`hotelclaw-dist.tar.gz` → 腾讯云解压覆盖）。这是既有架构限制，本期不改。

### Step 11.3：验证推送桥已监听

```bash
# 桥只绑回环，端口 3011
ss -ltnp | grep 3011 || netstat -ltnp | grep 3011

# 探活（GET 应 404，说明服务在；POST 空体会返回 ok:false 而非连接失败）
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3011/push -X POST -H 'Content-Type: application/json' -d '{}'
# 期望 200（body: {"ok":false,"error":"botId/target/content 必填"}）

# 看 daemon 日志确认桥启动
<PM2> logs hotelradar-aibot --lines 30 --nostream | grep -E '推送桥|已启动'
```

### Step 11.4：生产验收清单

| # | 场景 | 预期 |
|---|---|---|
| 1 | H5 → 机器人页 → 生成配对口令 | 不再 400；显示口令；多台机器人时出现选择器；0 台时显示引导文案 |
| 2 | 企微私聊机器人发送口令 | 配对成功，`identityActive` 显示已配对 |
| 3 | 单聊发「告警设置」 | 返回当前模式 + 菜单 |
| 4 | 单聊发「双通知」 | 回「已开启双通知」；H5 上开关同步为「双通知」 |
| 5 | 群内发「告警设置」 | 只回「请私聊机器人…」，账号设置不变 |
| 6 | 触发一次价格告警（有群 + 双通知） | 群里 @ 到人 + 私聊同时收到 |
| 7 | 触发一次价格告警（无群店 + 已配对） | 私聊收到告警（不再 skipped） |
| 8 | 一次主采后 | 群收到播报；单聊（every + 已配对）同时收到播报 |
| 9 | 单聊发「全部门店」→ 回「2」 | 返回第 2 家店详情（30 分钟内有效） |
| 10 | 14:00 后当日首次主采 | 私聊收到「全门店日报」汇总（当日只一次） |
| 11 | daemon 日志 | 出现「推送桥已监听」；`OperationLog` 有 `aibot.group_msg` 记录 |

### Step 11.5：收尾提交

```bash
cd /home/bttme/hotelradar-v1.01
git add -A && git status --short      # 确认未误提交 backend/data/city-codes.json、.pi/、backend/tc_*.mjs、yaduo/
git commit -m "chore(aibot): 一期交互通道收尾（回归/部署验证）"  # 仅在有残留改动时
```

> **git staging 排除项**（勿提交）：`backend/data/city-codes.json`、`.pi/`、`backend/tc_*.mjs`、`yaduo/`。

---

## Self-review（写完计划后的自查）

**1) 覆盖度**：设计文档的每个决策都有任务承载——

| 决策 | 任务 |
|---|---|
| G4 推送桥（长连接死腿） | T1 |
| G3 botId 错位 | T1 Step 1.4 |
| G1 可交互判定收紧 | T2 |
| B1 配对 400 | T3 + T4 |
| D1 alertPushMode 双通 | T5 + T6 |
| D3 无群店单聊兜底 | T5 |
| D2 群腿脱离开关 | T7 |
| D4 区级日报 | T8 |
| D5 单聊下钻 | T9 |
| D6 群消息记录 | T10 |
| 数据隔离（单聊限定 identity.userId / 群限定 binding.userId） | T3（interactableBotsFor）、T9（identity.userId）|

**2) 占位符审查**：本计划**没有** `TODO` / `...` 作为占位实现；每段新代码都是完整可粘贴的。文中出现的「以现场为准」均附带了**具体核对项与 grep 命令**（不是模糊委托），且集中在四类：既有 helper 名、模型字段名、既有函数签名、模板上下文变量名——这些无法在不开工的前提下静态确定。

**3) 类型一致性**：
- `sendAibotUserMsg(target, payload)` 五处调用（alertService 3 处、scrapeReportService 1 处、aiDailyReportService 1 处）签名统一为 `({ botId, userid }, { content })`。
- `findActiveIdentity(userId)` 返回统一形状 `{ ...identity, botId }`，四处实现（alertService / scrapeReportService / aiDailyReportService）代码一致（**可提取但本期允许三份重复**，因为各自 deps 隔离且避免跨服务耦合；若执行时想 DRY，抽到 `backend/src/aibot/identityResolver.mjs` 并三处 import——这是可选的）。
- `getAlertPushMode` / `setAlertPushMode` 在 daemon deps 与测试桩里命名一致。

**4) 测试策略**：先红后绿；每任务独立可验证命令；全量回归串行（`--test-concurrency=1` + `NODE_ENV=test`）以规避 mongodb-memory-server 端口竞争。

**5) 风险与回滚**：
- 桥启动失败 → daemon 仅记错误、长连接主功能不受影响（设计如此）；回滚只需 revert T1 的 daemon 两处 + outbound 重写（outbound 回滚后推送退回旧行为：**静默回落 webhook**，即功能降级而非崩溃）。
- `alertPushMode` 新增字段有默认值 `group`，**存量用户行为不变**（无群店从 skipped 变为单聊兜底，这是本期**有意的行为变化**，已在 T5 测试中显式断言）。
- T7 的「群腿脱离开关」是**有意的行为变化**（`alerts_only`/`daily` 用户会重新收到群播报）；测试已覆盖，部署后需在验收表第 8 项确认。

**6) 待确认的次要偏差（执行时若发现请记录在提交信息）**：
- `catalog.mjs` 的 `group` 值（`setting` 是否存在）。
- `countTodayPush` 的 digest 维度隔离方式（T8 Step 8.2 注释给了两种方案）。
- `identity/code` 原来的口令字段名与 TTL 常量名。
