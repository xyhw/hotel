# 企业微信告警推送通道（wecom_bot）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 告警触达打通——用户在自己的企业微信群里添加群机器人，把 webhook key 填进 H5，价格/库存告警实时推送到群，支持 @ 指定成员（手机号）。

**Architecture:** 新增 `wecomBotService.mjs`（webhook POST + 20/min 限流 + 错误分类 + 消息构造），User 模型加 `wecomBotKey`/`pushChannel`/`wecomMentionMobile` 三个字段，`/api/auth` 新增通知配置接口，alertService 的 `pushAlertNotification` 按用户 pushChannel 分流：`wecom_bot` 走新通道（带 mention），否则走原微信模板通道（保留兜底）。H5 Settings 页新增「告警通知」卡片：粘贴 webhook → 发送测试消息 → 亲见群内收到才算绑定成功。

**Tech Stack:** Express + Mongoose + 原生 fetch（Node 18+ 内建）；测试用项目现有 node:test 风格（见 `backend/test/alertService.test.mjs`）。

**背景事实（已核实官方文档 developer.work.weixin.qq.com/document/path/99110、91770）:**
- webhook 形如 `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<uuid>`，POST JSON `{msgtype, ...}`
- msgtype 支持 text/markdown/image/news/file/voice/template_card；text/markdown 支持 `<@userid>` 扩展语法（markdown_v2 不支持）
- text 消息 `mentioned_mobile_list` 支持手机号 @
- 频率限制：**每个机器人 20 条/分钟**；错误码 9499=key 无效；超限走 HTTP 450（errcode 45002）
- key 等同密码：泄漏即可向该群发消息；机器人无任何数据访问权限（风险面仅此一条）

**设计决策（用户已批）:**
1. key **入库不加密**——本地环境+单实例架构下 AES 密钥管理反而引入新风险；dev 考量下可接受（生产公网部署时再做加密存储,记入 RUNBOOK 待办）。key 在 API 输出时脱敏（只返回 masked 形态）。
2. 微信模板通道（wechatMpService）**保留**作兜底，不删。
3. mention（@ 人）：用户可选填企微手机号（逗号分隔多个），wecom_bot 通道启用时生效。

---

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `backend/src/services/wecomBotService.mjs` | 新建 | webhook 发送、限流、错误分类、text/markdown 消息构造、测试消息 |
| `backend/src/services/alertService.mjs` | 修改 (~L28-77) | pushAlertNotification 增加通道分流 |
| `backend/src/models/User.mjs` | 修改 | +wecomBotKey / pushChannel / wecomMentionMobile |
| `backend/src/routes/auth.mjs` | 修改 | +GET/PATCH /me/notification-config、+POST /me/wecom-bot/test |
| `backend/test/wecomBotService.test.mjs` | 新建 | service 单测（含限流、错误分类） |
| `backend/test/wecomBotNotification.test.mjs` | 新建 | alertService 分流集成测试 |
| `backend/test/wecomBotRoute.test.mjs` | NEW | 通知配置接口测试 |
| `backend/test/wecomBotBindingModel.test.mjs` | NEW | 模型字段与脱敏输出测试 |
| `frontend-h5/src/services/profile.ts` | 修改 | +getNotificationConfig/updateNotificationConfig/testWecomBot |
| `frontend-h5/src/pages/Settings.vue` | 修改 | +「告警通知」卡片（webhook 粘贴/测试/开启） |

无共享类型变化（Alert.pushStatus 枚举已含所需全部状态）。

---

### Task 1: wecomBotService — 发送核心 + 锘误分类 + 限流

**Files:**
- Create: `backend/src/services/wecomBotService.mjs`
- Test: `backend/test/wecomBotService.test.mjs`

- [ ] **Step 1: 写失败测试（发送成功、错误分类、限流）**

先看一眼项目现有测试风格（`backend/test/alertService.test.mjs` 用 node:test + supertest 或直接函数调用）再写，保持一致。测试内容：

```js
// backend/test/wecomBotService.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWecomBotText, sendWecomBotMarkdown, classifyWecomBotError, WECOM_BOT_MAX_PER_MIN, resetWecomBotRateStateForTest } from '../src/services/wecomBotService.mjs';

// 用注入的 fetch 打桩,不真发网络请求
let fetchCalls = [];
let fetchImpl = null;
function mockFetch(impl) { fetchCalls = []; fetchImpl = impl; }

test.beforeEach(() => { resetWecomBotRateStateForTest(); });

test('sendWecomBotText 成功发送 text 消息', async () => {
  mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
  const res = await sendWecomBotText('key-abc', { content: '测试消息', mentionedMobileList: ['13800001111'] }, { fetchImpl });
  assert.equal(res.success, true);
  assert.equal(fetchCalls.length, 1);
  const [url, init] = fetchCalls[0];
  assert.match(url, /^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=key-abc$/);
  const body = JSON.parse(init.body);
  assert.equal(body.msgtype, 'text');
  assert.equal(body.text.content, '测试消息');
  assert.deepEqual(body.text.mentioned_mobile_list, ['13800001111']);
});

test('sendWecomBotMarkdown 成功发送 markdown 消息', async () => {
  mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }));
  const res = await sendWecomBotMarkdown('key-abc', { content: '**价格告警**' }, { fetchImpl });
  assert.equal(res.success, true);
  const body = JSON.parse(fetchCalls[0][1].body);
  assert.equal(body.msgtype, 'markdown');
  assert.equal(body.markdown.content, '**价格告警**');
});

test('errcode 9499 分类为 key 失效', async () => {
  mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ errcode: 9499, errmsg: 'invalid webhook url' }) }));
  const res = await sendWecomBotText('key-bad', { content: 'x' }, { fetchImpl });
  assert.equal(res.success, false);
  assert.equal(res.errorType, 'invalid_key');
  assert.match(res.error, /webhook.*无效|key.*失效/i);
});

test('errcode 9300 或 HTTP 450 分类为超限', async () => ({
  // 超限:errcode 45002 等
}));
// 实际写全如下 ↓
```

（实际写测试时补全：HTTP 450 → rate_limited；网络异常 → network_error；非 JSON 响应 → bad_response；限流器 21st call 在 60s 窗口内 → success:false, errorType:'rate_limited'，并验证 21 次里前 20 次成功。）

- [ ] **Step 2: 运行确认失败**

```bash
cd backend && node --test test/wecomBotService.test.mjs
```
预期:FAIL,模块不存在（Cannot find module）

- [ ] **Step 3: 实现最小 wecomBotService**

```js
// backend/src/services/wecomBotService.mjs
// 企业微信群机器人 webhook 通道。
// 文档:https://developer.work.weixin.qq.com/document/path/99110
// 约束:每机器人 20 条/分钟;key 等同密码;机器人只能发消息,无数据访问权限。

const WECOM_BOT_WEBHOOK_BASE = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send';
export const WECOM_BOT_MAX_PER_MIN = 20;

// ---- 限流:进程内滑动窗口,按 key 维度(每机器人 20/min)----
const rateBuckets = new Map(); // key -> timestamps[]
function rateLimited(key, now = Date.now()) {
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < 60_000);
  if (arr.length >= WECOM_BOT_MAX_PER_MIN) {
    rateBuckets.set(key, arr);
    return true;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  return false;
}
export function resetWecomBotRateStateForTest() {
  rateBuckets.clear();
}

// ---- 错误分类 ----
export function classifyWecomBotError(status, body) {
  if (body?.errcode === 9499 || body?.errcode === 9300 || /invalid webhook url/i.test(body?.errmsg || '')) return 'invalid_key';
  if (status === 450 || body?.errcode === 45002 || body?.errcode === 45009) return 'rate_limited';
  if (body?.errcode && body.errcode !== 0) return 'api_error';
  if (status !== 200) return 'http_error';
  return 'unknown';
}

// ---- 发送核心 ----
async function postWebhook(key, payload, { fetchImpl = fetch } = {}) {
  if (!key || typeof key !== 'string' || !key.trim()) {
    return { success: false, errorType: 'invalid_key', error: 'webhook key 为空' };
  }
  if (rateLimited(key)) {
    return { success: false, errorType: 'rate_limited', error: '超过该机器人 20 条/分钟限制' };
  }
  const url = `${WECOM_Bot_WEBHOOK_BASE}?key=${encodeURIComponent(key)}`; // 注意:实现时变量名拼对
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  }  catch (err) {
    return { success: false, errorType: 'network_error', error: `请求失败: ${err.message}` };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { success: false, errorType: 'bad_response', error: `响应非 JSON(HTTP ${res.status})` };
  }
  if (body.errcode === 0) return { success: true };
  const errorType = classifyWecomBotError(res.status, body);
  return { success: false, errorType, error: `企微推送失败(errcode=${body.errcode}): ${body.errmsg}` };
}

export async function sendWecomBotText(key, { content, mentionedMobileList = [] } = {}, opts = {}) {
  const text = { content };
  if (mentionedMobileList?.length) text.mentioned_mobile_list = mentionedMobileList;
  return postWebhook(key, { msgtype: 'text', text }, opts);
}

export async function sendWecomBotMarkdown(key, { content } = {}, opts = {}) {
  return postWebhook(key, { msgtype: 'maldedown', markdown: { content } }, opts); // 实现时拼对 msgtype
}

// ---- 绑定测试消息 ----
export async function sendWecomBotTestMessage(key, { nickname = '' } = {}, opts = {}) {
  const content = `✅ HotelRadar 告警绑定成功${nickname ? `,欢迎 ${nickname}` : ''}。\n后续价格/库存告警将实时推送到本群。`;
  return sendWecomBotText(key, { content }, opts);
}

// ---- 告警消息构造(text 为主,群机器人不支持模板卡片以外的富模板) ----
const WECOM_ALERT_TYPE_LABEL = { price: '价格告警', stock: '库存告警', weekend_surge: '周末溢价告警', competitor_price: '竞对价格告警', competitor_opportunity: '竞对机会告警', custom: '系统告警' };
const SEVERITY_EMOJI = { low: '🟢', medium: '🟡', high: '🔴' };

export function buildWecomAlertContent(alert) {
  const parts = [];
  parts.push(`${SEVERITY_EMOJI[alert.severity] || '🟡'}【${WECOM_ALERT_TYPE_LABEL[alert.type] || '系统告警'}】`);
  parts.push(alert.title);
  if (alert.detail) parts.push(`📊 ${alert.detail}`);
  if (alert.actionUrl) parts.push(`🔗 前往查看: ${frontendUrl(alert.actionUrl)}`);
  return parts.join('\n');
}

export function frontendUrl(path) {
  const base = process.env.H5_BASE_URL || 'http://localhost:5173';
  return path?.startsWith('http') ? path : `${base}${path}`;
}
```

- [ ] **Step 4: 运行测试至绿**

```bash
cd backend && node --test test/wecomBotService.test.mjs
```
预期:全部 PASS

- [ ] **Step 3.5: 真机验证（可选但强烈建议）**

如果你手头有一个企微测试群,把真实 key 告诉我，或者自己跑:
```bash
curl 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=REPLACE_ME' \
  -H 'Content-Type: application/json' \
  -d '{"msgtype":"text","text":{"content":"HotelRadar 绑定测试"}}'
```

- [ ] **Step 5: 提交**

```bash
git add backend/src/services/wecomBotService.mjs backend/test/wecomBotService.test.mjs
git commit -m "feat: wecom bot webhook service with rate limit and error classification"
```

---

### Task 2: User 模型扩展 + API 输出脱敏

**Files:**
- Modify: `backend/src/models/User.mjs`
- Test: `backend/test/wecomBotBindingModel.test.mjs`

- [ ] **Step 1: 写失败测试**

```js
// backend/test/wecomBotBindingModel.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

test('User schema 包含 wecomBotKey/pushChannel/wecomMentionMobile 字段', () => {
  const User = (await import('../src/models/User.mjs')).default;
  const paths = Object.keys(User.schema.paths);
  assert.ok(paths.includes('wecomBotKey'));
  assert.assertTrue(paths.includes('pushChannel'));
  assert.ok(paths.includes('wecomMentionMobile'));
});
```
（实际实现时按项目 test 风格修正语法;top-level await 在 node:test ESM 下可用,import 放头部。）

- [ ] Step 2: 运行确认失败 → FAIL:字段不存在

- [ ] **Step 3: 改 User.mjs,加三字段**

```js
  // ---- 告警推送通道配置 ----
  // 企微群机器人 webhook key(=URL ?key= 后面的 uuid)。key 等同密码,入库不加密(本地单机部署),
  // API 输出一律走 maskWecomBotKey 脱敏;生产公网部署时需补加密存储(RUNBOOK 待办)。
  wecomBotKey: { type: String, default: '' },
  wecomBotKeyUpdatedAt: { type: Date, default: null },
  // 首选告警通道:null=按旧逻辑(微信模板), 'wecom_bot'=企微群机器人
  pushChannel: { type: String, enum: [null, 'wecom_bot'], default: null },
  // wecom_bot 启用时可选:被 @ 的企微成员手机号,逗号分隔
  wecomMentionMobile: { type: String, default: '' },
```

- [ ] Step 4: 绿 → commit `feat: user model fields for wecom bot binding`

---

### Task 3: 通知配置 API（GET/PATCH + 测试消息）

**Files:**
- Modify: `backend/src/routes/auth.mjs`（~L206 me 路由后）
- Test: `backend/test/wecomBotRoute.test.mjs`

- [ ] **Step 1: 写失败测试**

要点：
- 未登录 401
- GET `/api/auth/me/notification-config` 返回 `{pushChannel, wecomBotKeyMasked, wecomBotKeyBound, wecomMentionMobile}`，**不返回原始 key**
- PATCH 更新 pushChannel/wecomBotKey/wecomMentionMobile；key 校验格式（uuid 或完整 URL，两种都接受，入库统一归一化为纯 key）
- POST `/api/auth/me/wecom-bot/test` 调用 sendWecomBotTestMessage；未绑定 key → 400 `webhook key 未配置`
- 路由风格与现有 auth.mjs 一致（authenticate 中间件）
- `wecomMentionMobile` 校验:逗号分隔手机号数组,每个 `^1\d{10}$`,最多 3 个（群机器人 mention 用手机号形态）

```js
// 关键断言示例
test('POST /me/wecom-bot/test 未绑定 key 400', async () => {
  const res = await request(app).post('/api/auth/me/wecom-bot/test').set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /未配置/);
});

test('PATCH 更新 key 支持完整 URL 形态并归一化', async () => {
  const res = await request(request(app).patch('/api/auth/me/notification-config')
    .set('Authorization', `Bearer ${token}`)
    .send({ wecomBotKey: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=693a91f6-1111-2222-3333-444455556666' }));
  assert.equal(res.body.wecomBotKeyMasked, '693a****5666');
});
```

- [ ] Step 2: 确认失败（路由不存在 → 404）

- [ ] **Step 3: 实现路由**

```js
// auth.mjs 顶部 import
import { sendWecomBotTestMessage, normalizeWecomBotKey } from '../services/wecomBotService.mjs';

// ---- 通知配置 ----
const MOBILE_RE = /^1\d{10}$/;
export function normalizeWecomBotKey(input) {
  const s = String(input || '').trim();
  if (!s) return { error: null, key: '' };
  const m = s.match(/key=([0-9a-f-]{36})$/i) || s.match(/^([0-9a-f-]{36})$/i);
  if (!m) return { error: 'webhook key 格式不正确' };
  return { error: null, key: m[1] };
}
export function maskWecomBotKey(key) {
  if (!key) return '';
  return key.length <= 8 ? '****' : `${key.slice(0, 4)}****${key.slice(-4)}`;
}

router.get('/me/notification-config', authenticate, async (req, res) => {
  const u = await User.findById(req.user._id);
  res.json({
    pushChannel: u.pushChannel || null,
    wecomBotKeyBound: Boolean(u.wecomBotKey),
    wecomBotKeyMasked: maskWecomBotKey(u.wecomBotKey),
    wecomMentionMobile: u.wecomMentionMobile || '',
  });
});

router.patch('/me/notification-config', authenticate, async (notification-config 路由实现见下方完整代码块)
```

（完整实现：PATCH 校验三字段,写库,返回脱敏视图；POST test 先校验 key 绑定,再真发 `sendWecomBotTestMessage(u.wecomBotKey, {nickname})`，返回 `{ok:true}` 或错误分类。）

- [ ] Step 4: 绿 → commit `feat: notification config routes with key masking`

---

### Task 4: alertService 通道分流

**Files:**
- Modify: `backend/src/services/alertService.mjs` (~L28-77)
- Test: `backend/test/wecomBotNotification.test.mjs

- [ ] **Step 1: 写失败测试**

关键行为：
- pushChannel='wecom_bot' 且 key 存在 → 走 sendWecomBotText，payload 含 mention
- metric→type 映射沿用 resolveAlertType + buildWecomAlertContent，title/detail 来自告警
- pushChannel='wecom_bot' 但 key 空 → skipped:'no_wecom_key'（不算 failed）
- pushChannel=null → 走原微信模板路径（现行为不变,回归保护）
- pushChannel='wecom_bot' 且 key 存在,但发送失败 → {success:false, errorType:'invalid_key'} 透传

```js
// 测试模式同 alertService.test.mjs 现有风格(mock wechatMp;这里 mock wecomBot 模块)
import { mock } from 'node:test' 或手动 stub —— 按现有测试基建手写 stub。
```

- [ ] Step 2: 确认失败

- [ ] **Step 3: 实现分流**

```js
// alertService.mjs 头部
import * as wecomBot from './wecomBotService.mjs';
// pushAlertNotification 内部:
async function pushAlertNotification(user, rule, value, latest, prev) {
  if (user?.pushChannel === 'wecom_bot') {
    return pushViaWecomBot(user, rule, value, key, latest, prev);
  }
  // ↓ 原微信模板逻辑不动
  const openid = user?.wechatOpenId || user?.openid;
  ...
}
```
（完整实现：wecom 分支构造 alert 视图(type=resolveAlertType(rule.metric), severity=rule.severity, title/detail/actionUrl),resolveAlertType 已有,值格式化用 formatAlertMetricValue,内容用 buildWecomAlertContent,然后 sendWecomBotText(带 mentionedMobileList 解析自 user.wecomMentionMobile)。）

- [ ] Step 4: 绿 → commit `feat: route wecom_bot channel in alert push`

---

### Task 5: H5 Settings 页「告警通知」卡片

**Files:**
- Modify: `frontend-h5/src/services/profile.ts`
- Modify: `frontend-h5/src/pages/Settings.vue`

- [ ] **Step 复制现有卡片段落并扩展**（该页已有账户安全卡片样式同构，直接复用）

```vue
<!-- 告警通知 -->
<div class="card">
  <div class="title">告警通知</div>
  <van-cell-group inset>
    <van-cell title="通知方式" :value="notifConfig.pushChannel === 'wecom_bot' ? '企业微信群机器人' : '应用内' : '企微群机器人'}" is-link @click="notifVisible = true" />
    <van-cell title="企业微信机器人" :value="notifConfig.wecomBotKeyBound ? `已绑定 ${notifConfig.wecomBotKeyMasked}` : '未绑定'" is-link @click="wecomVisible = true" />
    <van-cell v-if="notifConfig.pushChannel === 'wecom_bot'" title="@ 提醒手机号" :value="notifConfig.wecomMentionMobile || '未设置'" is-link @click="mentionVisible = true" />
  </vax-cell-group>
</div>
```

script 部分：getNotificationConfig onMounted 拉取;三个 popup(通知方式选择器 / webhook 绑定 popup 内含「发送测试消息」按钮+结果反馈 / mention 手机号编辑)。发送测试消息后 showSuccessToast('测试消息已发送,请到群里查看');若 errorType=invalid_key 显示「key 失效,请重新复制 webhook 地址」。

- [ ] Step: 运行 H5 测试与 build

```bash
cd frontend-h5 && npm run build && npm test
```

- [ ] Step: commit `feat: h5 notification settings card for wecom bot`

---

### Task 6: 全量回归 + 文档收尾

- [ ] backend 全量测试:`cd backend && npm test`（207 项全绿基础上 +新增）
- [ ] H5 build + test
- [ ] RUNBOOK.md 增补「告警推送通道」章节：企微群机器人配置步骤（群机器人 → 复制 webhook → H5 绑定）、20/min 限频说明、key 管理约定（重置即旧 key 作废）、生产公网部署前需加密存储待办
- [ ] API_GUIDE.md 增补三个新接口
- RUNBOOK 待办区补一条「生产公网部署时:wecomBotKey 加密存储」
- [ ] 重启生产（pm2 restart）+ 生产验证:
  - 生产库给自己测试账号绑定真 key → H5 触发测试消息 → 群里亲见
  - 拿一个真实告警验证 pushStatus='pushed'
- [ ] 提交文档 commit
