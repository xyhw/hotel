# 智能机器人单聊（人视角交互）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让用户能在企微里直接私聊机器人，以「人」的视角查看自己全部门店（而非只能在群里按门店查询）。

**Architecture:** 新增 `AibotIdentity` 模型建立「企微 userid ↔ 系统账号」映射，通过一次性口令（复用 `bindingCode.mjs`）在单聊内完成自助配对；`commandRouter.mjs` 增加单聊分支 `handleSingleChat`（群分支一行不改），单聊指令集屏蔽群语义指令并新增「全部门店概览」；H5 `RobotNotice.vue` 增加配对口令入口。

**Tech Stack:** Node.js ESM / Mongoose / node:test；Vue 3 + Vant（frontend-h5）；企微 aibot-node-sdk 长连接。

**Spec:** `docs/superpowers/specs/2026-10-03-aibot-single-chat-design.md`

---

## 文件结构

| 文件 | 职责 | 动作 |
|---|---|---|
| `backend/src/models/AibotIdentity.mjs` | 「人 ↔ 企微身份」映射模型（唯一索引 `{botRef,wecomUserid}`） | 新建 |
| `backend/src/config/syncIndexes.mjs` | 注册新模型索引同步 | 修改 |
| `backend/src/aibot/commandRouter.mjs` | 放行单聊 + `handleSingleChat` + 单聊指令集 + 配对 | 修改 |
| `backend/src/aibot/catalog.mjs` | 登记新意图（`all_hotels`、`identity_pair`） | 修改 |
| `backend/src/aibot/daemon.mjs` | `buildDbDepsFromModels` 补单聊所需依赖 | 修改 |
| `backend/src/routes/aibot.mjs` | 3 个 identity 接口 | 修改 |
| `frontend-h5/src/pages/RobotNotice.vue` | 「单聊配对」卡片 | 修改 |
| `frontend-h5/src/services/aibot.ts` | API 封装 | 修改 |
| `backend/test/aibotSingleChat.test.mjs` | 单聊路由 + 配对单测 | 新建 |
| `backend/test/aibotIdentityModel.test.mjs` | 模型索引单测 | 新建 |

---

## Task 1: `AibotIdentity` 模型

**Files:**
- Create: `backend/src/models/AibotIdentity.mjs`
- Test: `backend/test/aibotIdentityModel.test.mjs`

- [ ] **Step 1: 写失败测试**

创建 `backend/test/aibotIdentityModel.test.mjs`：

```js
// AibotIdentity 模型:人 ↔ 企微身份映射。唯一索引确保同一机器人下一个人只有一条身份。
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AibotIdentity from '../src/models/AibotIdentity.mjs';

describe('AibotIdentity 模型', () => {
  before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/hotelradar_test');
    await AibotIdentity.syncIndexes();
  });
  after(async () => {
    await AibotIdentity.deleteMany({});
    await mongoose.disconnect();
  });

  it('创建 pending 身份，默认字段正确', async () => {
    const doc = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'zhangsan',
    });
    assert.equal(doc.status, 'pending');
    assert.equal(doc.identityCodeHash, '');
    assert.equal(doc.identityCodeExpireAt, null);
    assert.equal(doc.label, '');
  });

  it('同一机器人下同一 wecomUserid 不可重复(唯一索引)', async () => {
    const botRef = new mongoose.Types.ObjectId();
    await AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: 'dup' });
    await assert.rejects(
      () => AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: 'dup' }),
      (err) => err.code === 11000,
    );
  });

  it('不同机器人下同一 wecomUserid 可共存(跨机器人隔离)', async () => {
    const a = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'shared-id',
    });
    const b = await AibotIdentity.create({
      userId: new mongoose.Types.ObjectId(),
      botRef: new mongoose.Types.ObjectId(),
      wecomUserid: 'shared-id',
    });
    assert.notEqual(String(a._id), String(b._id));
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend && node --test test/aibotIdentityModel.test.mjs`
Expected: FAIL —— `Cannot find module '../src/models/AibotIdentity.mjs'`

- [ ] **Step 3: 写模型实现**

创建 `backend/src/models/AibotIdentity.mjs`：

```js
// src/models/AibotIdentity.mjs
// 单聊身份映射:企微成员 userid ↔ 系统账号。
// 与 AibotBinding 的区别:Binding 是「人 × 店 × 群」(hotelId 必填),
// Identity 是「人 × 企微身份」(无酒店、无群),支撑单聊的「人视角」。
// 生命周期:用户 H5 生成口令 → pending → 私聊发送口令 → 校验写 wecomUserid → active
import mongoose from 'mongoose';

const identitySchema = new mongoose.Schema({
  // 归属系统账号(数据隔离铁律:所有单聊查询按此 userId 限定)
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // 哪台机器人(同一机器人下一个人只有一条身份)
  botRef: { type: mongoose.Schema.Types.ObjectId, ref: 'AibotBot', required: true },
  // 企微成员 userid(单聊时由帧的 body.from.userid 提供)
  wecomUserid: { type: String, required: true, trim: true },
  // 展示用备注(企微昵称/用户自填),便于 H5 上区分多台机器人下的身份
  label: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'active'], default: 'pending', index: true },
  // 配对令牌:pending 态有效;哈希存储,15 分钟过期(复用 bindingCode 模式)
  identityCodeHash: { type: String, default: '' },
  identityCodeExpireAt: { type: Date, default: null },
  boundAt: { type: Date, default: null },
  lastMsgAt: { type: Date, default: null },
}, { timestamps: true });

// 同一机器人下同一企微成员只允许一条身份(防重复配对/静默覆盖)
identitySchema.index({ botRef: 1, wecomUserid: 1 }, { unique: true });

identitySchema.methods.isActive = function () {
  return this.status === 'active';
};

export default mongoose.model('AibotIdentity', identitySchema);
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd backend && node --test test/aibotIdentityModel.test.mjs`
Expected: PASS（3 tests）

- [ ] **Step 5: 注册索引同步**

修改 `backend/src/config/syncIndexes.mjs`：

在 import 区（第 10 行 `import UserGroup from '../models/UserGroup.mjs';` 之后）追加：

```js
import AibotIdentity from '../models/AibotIdentity.mjs';
```

并把 `MODELS` 行（第 15 行）改为：

```js
// AibotIdentity: {botRef,wecomUserid} 唯一索引(同一机器人下一个人只有一条身份)
const MODELS = [ScrapeJob, AibotBot, AibotBinding, UserGroup, AibotIdentity];
```

- [ ] **Step 6: 提交**

```bash
git add backend/src/models/AibotIdentity.mjs backend/src/config/syncIndexes.mjs backend/test/aibotIdentityModel.test.mjs
git commit -m "feat(aibot): 新增单聊身份映射模型 AibotIdentity"
```

---

## Task 2: 单聊依赖（daemon 侧）

**Files:**
- Modify: `backend/src/aibot/daemon.mjs`（`buildDbDepsFromModels`，约 `:50-205`）
- Test: `backend/test/aibotSingleChat.test.mjs`

- [ ] **Step 1: 写失败测试**

创建 `backend/test/aibotSingleChat.test.mjs`（本任务只加依赖部分，路由测试在 Task 3/4 追加）：

```js
// 单聊路由:deps 契约 + handleSingleChat 行为。
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { buildDbDepsFromModels } from '../src/aibot/daemon.mjs';

describe('单聊 deps 契约', () => {
  const stubModels = {
    Alert: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) },
    ScrapeRecord: { findOne: () => ({ sort: () => ({ lean: async () => null }) }) },
    MonitorList: { find: () => ({ sort: () => ({ lean: async () => [] }) }) },
    AibotBot: { findById: () => ({ select: () => ({ lean: async () => null }) }) },
    AibotBinding: {},
    AibotIdentity: {
      findOne: () => ({ lean: async () => null }),
      findById: () => ({ lean: async () => null }),
      updateOne: async () => ({ modifiedCount: 1 }),
    },
  };

  it('deps 暴露单聊所需的 identity 方法', () => {
    const deps = buildDbDepsFromModels(stubModels);
    assert.equal(typeof deps.findIdentity, 'function');
    assert.equal(typeof deps.activateIdentity, 'function');
    assert.equal(typeof deps.listAllHotelsOverview, 'function');
  });

  it('findIdentity 无记录时返回 null', async () => {
    const deps = buildDbDepsFromModels(stubModels);
    const r = await deps.findIdentity('bot1', 'zhangsan');
    assert.equal(r, null);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: FAIL —— `deps.findIdentity is not a function`（`typeof undefined` 断言失败）

- [ ] **Step 3: 实现 daemon 依赖**

修改 `backend/src/aibot/daemon.mjs`：

(a) `loadModels()`（约 `:32-39`）的 return 前追加 AibotIdentity：

```js
  const AibotIdentity = mongoose.models.AibotIdentity || (await import('../models/AibotIdentity.mjs')).default;
  return { Alert, ScrapeRecord, MonitorList, AibotBot, AibotBinding, AibotIdentity };
```

（即把原 `return { Alert, ScrapeRecord, MonitorList, AibotBot, AibotBinding };` 整行替换为上面两行。）

(b) `buildDbDepsFromModels({ Alert, ScrapeRecord, MonitorList, AibotBot, AibotBinding })` 的**解构签名**改为：

```js
export function buildDbDepsFromModels({ Alert, ScrapeRecord, MonitorList, AibotBot, AibotBinding, AibotIdentity }) {
```

(c) 在 `buildDbDepsFromModels` 返回的对象里（`isBindingCodeValid,` 那一行之前）插入三个方法：

```js
    // ---- 单聊身份（人视角）----
    // 按机器人 + 企微成员 userid 查身份映射。
    // 数据隔离:单聊所有查询最终都用 identity.userId 限定。
    findIdentity: async (botId, wecomUserid) => {
      // botId 是企微侧 id,需先解析成 AibotBot._id 再比 botRef
      const bot = botId ? await AibotBot.findOne({ botId }).select('_id').lean() : null;
      if (!bot) return null;
      return AibotIdentity.findOne({ botRef: bot._id, wecomUserid }).lean();
    },
    // 配对成功:写入 wecomUserid 并置 active(口令单次消费,清空哈希)
    activateIdentity: async (identityId, wecomUserid) => {
      await AibotIdentity.updateOne(
        { _id: identityId },
        {
          $set: {
            wecomUserid,
            status: 'active',
            boundAt: new Date(),
            identityCodeHash: '',
            identityCodeExpireAt: null,
          },
        },
      );
      return true;
    },
    // 单聊「全部门店概览」:该账号全部监控店 + 最新价 + 今日告警数。
    // 排序:告警优先,其次添加时间(spec §11 已确认)。
    listAllHotelsOverview: async (userId) => {
      const hotels = await MonitorList.find({ userId, isActive: true }).sort({ addedAt: 1 }).lean();
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const rows = [];
      for (const h of hotels) {
        const rec = await ScrapeRecord.findOne({ userId, hotelId: h.hotelId, rooms: { $exists: true, $ne: [] } })
          .sort({ scrapedAt: -1 }).lean();
        const alertCount = await Alert.countDocuments({ userId, hotelId: h.hotelId, sentAt: { $gte: dayStart } });
        rows.push({
          hotelId: h.hotelId,
          hotelName: h.name || h.hotelId,
          minPrice: rec?.minPrice ?? null,
          soldOutRate: rec?.soldOutRate ?? null,
          alertCount,
        });
      }
      // 告警数降序,其次保持 addedAt 升序(稳定排序)
      return rows.slice().sort((a, b) => b.alertCount - a.alertCount);
    },
    // 身份活最近活跃时间回写(尽力而为)
    touchIdentity: async (identityId) => {
      await AibotIdentity.updateOne({ _id: identityId }, { $set: { lastMsgAt: new Date() } }).catch(() => {});
    },
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: PASS（2 tests）

- [ ] **Step 5: 提交**

```bash
git add backend/src/aibot/daemon.mjs backend/test/aibotSingleChat.test.mjs
git commit -m "feat(aibot): 守护进程补充单聊身份依赖"
```

---

## Task 3: 单聊路由放行 + 冷启动引导

**Files:**
- Modify: `backend/src/aibot/commandRouter.mjs`（`:450-460` 守卫、文件尾部新增 `handleSingleChat`）
- Test: `backend/test/aibotSingleChat.test.mjs`（追加）

- [ ] **Step 1: 写失败测试**

在 `backend/test/aibotSingleChat.test.mjs` 追加：

```js
import { handleSingleChat, handleAibotCommand, HANDLER_NO_REPLY } from '../src/aibot/commandRouter.mjs';

// 构造单聊帧
function singleFrame(text, userid = 'zhangsan', botId = 'bot-1') {
  return {
    botId,
    frame: { body: { chattype: 'single', from: { userid }, text: { content: text }, msgtype: 'text' } },
  };
}

describe('单聊冷启动（未配对）', () => {
  it('未配对时任何内容都给引导文案', async () => {
    const deps = { findIdentity: async () => null };
    const out = await handleSingleChat(singleFrame('你好'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
  });

  it('单聊不受群守卫拦截(不再返回 NO_REPLY)', async () => {
    const out = await handleAibotCommand(singleFrame('你好'), { findIdentity: async () => null });
    assert.notEqual(out, HANDLER_NO_REPLY);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: FAIL —— `handleSingleChat is not a function` / `not equal` 断言失败

- [ ] **Step 3: 实现放行与单聊分支**

修改 `backend/src/aibot/commandRouter.mjs`：

(a) 文件顶部 import 区追加（`bindingCode.mjs` 那行改为带更多导出）：

```js
import { isBindingCodeValid, normalizeBindingCode } from './bindingCode.mjs';
```

(b) `handleAibotCommand` 的守卫（`:452-453`）改为：

```js
    const body = frameInfo?.frame?.body;
    if (!body) return HANDLER_NO_REPLY;
    // 单聊（人视角）走独立分支：群逻辑一行不动，零回归风险。
    if (body.chattype === 'single') return handleSingleChat(frameInfo, deps);
    if (body.chattype !== 'group') return HANDLER_NO_REPLY;
```

(c) 文件末尾（`handleAibotCommand` 之后）追加单聊分支。本任务只实现冷启动，指令分发在 Task 4：

```js
// ---- 单聊（人视角）----
// 单聊无 chatid（SDK:chatid 仅群聊返回），会话身份由 from.userid 决定。
// 与群聊的区别:数据身份是「账号」而非「门店群」。
const SINGLE_PAIR_GUIDE = [
  '👋 我是 HotelRadar 酒店助手',
  '我可以帮你随时查看门店价格、库存、竞对与 AI 定价建议。',
  '',
  '要开始使用，请先完成一次配对：',
  '1. 打开 App「我的 → 智能机器人与群通知」',
  '2. 点「生成配对口令」',
  '3. 把口令发给我（如 HR-XXXXXX）',
  '',
  '（你也可以直接问「你能干什么」查看全部能力）',
].join('\n');

export async function handleSingleChat(frameInfo, deps) {
  try {
    const body = frameInfo?.frame?.body;
    if (!body) return HANDLER_NO_REPLY;
    const userid = body.from?.userid || '';
    const raw = String(body.text?.content || '').trim();
    if (!userid) return HANDLER_NO_REPLY;

    const identity = typeof deps.findIdentity === 'function'
      ? await deps.findIdentity(frameInfo.botId, userid)
      : null;

    // 已配对:走单聊指令分发（Task 4）
    if (identity && identity.status === 'active') {
      return handleSingleCommand(raw, identity, deps);
    }

    // 未配对:冷启动引导（A2：先给价值，再引导配对）
    return { kind: 'reply', content: SINGLE_PAIR_GUIDE };
  } catch (err) {
    console.error('[aibot] 单聊处理异常:', err.message);
    return { kind: 'reply', content: '😥 处理出现错误，请稍后再试。' };
  }
}
```

(d) 暂时定义一个占位实现，Task 4 会替换（**本步骤只为了让文件可运行**）：

```js
// 占位:Task 4 实现完整单聊指令分发
async function handleSingleCommand(raw, identity, deps) {
  if (typeof deps.listAllHotelsOverview === 'function' && /全部门店|所有门店|门店概览/.test(raw)) {
    return { kind: 'reply', content: '（门店概览待实现）' };
  }
  return { kind: 'reply', content: SINGLE_PAIR_GUIDE };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: PASS（4 tests）

- [ ] **Step 5: 提交**

```bash
git add backend/src/aibot/commandRouter.mjs backend/test/aibotSingleChat.test.mjs
git commit -m "feat(aibot): 放行单聊并加入冷启动配对引导"
```

---

## Task 4: 单聊指令集（屏蔽群语义 + 全部门店概览）

**Files:**
- Modify: `backend/src/aibot/commandRouter.mjs`（替换 Task 3 的占位 `handleSingleCommand`）
- Modify: `backend/src/aibot/catalog.mjs`（新增 `all_hotels` 意图）
- Test: `backend/test/aibotSingleChat.test.mjs`（追加）

- [ ] **Step 1: 写失败测试**

在 `backend/test/aibotSingleChat.test.mjs` 追加：

```js
const activeIdentity = { _id: 'id1', status: 'active', userId: 'u1', botRef: 'b1', wecomUserid: 'zhangsan' };
function depsWithActive(extra = {}) {
  return {
    findIdentity: async () => activeIdentity,
    touchIdentity: async () => {},
    ...extra,
  };
}

describe('单聊指令集（已配对）', () => {
  it('群语义指令被屏蔽并给出提示', async () => {
    for (const t of ['绑定 HR-ABC123', '解绑', '本群酒店', '切换 1']) {
      const out = await handleSingleChat(singleFrame(t), depsWithActive());
      assert.match(out.content, /门店群里使用/, `「${t}」应被屏蔽`);
    }
  });

  it('全部门店概览:走 listAllHotelsOverview 并逐店一行', async () => {
    const deps = depsWithActive({
      listAllHotelsOverview: async () => ([
        { hotelId: 'h1', hotelName: '甲店', minPrice: 328, soldOutRate: 12, alertCount: 1 },
        { hotelId: 'h2', hotelName: '乙店', minPrice: 456, soldOutRate: 0, alertCount: 0 },
      ]),
    });
    const out = await handleSingleChat(singleFrame('全部门店'), deps);
    assert.match(out.content, /甲店/);
    assert.match(out.content, /乙店/);
    assert.match(out.content, /¥328/);
  });

  it('概览/价格等按 identity.userId 查询', async () => {
    let seen = null;
    const deps = depsWithActive({
      listUserHotels: async (userId) => { seen = userId; return [{ hotelId: 'h1', hotelName: '甲店', minPrice: 300 }]; },
    });
    await handleSingleChat(singleFrame('我的酒店'), deps);
    assert.equal(seen, 'u1');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: FAIL —— 「全部门店」返回占位文案 / 群语义指令未被屏蔽

- [ ] **Step 3: 实现单聊指令分发**

修改 `backend/src/aibot/commandRouter.mjs`：把 Task 3 的占位 `handleSingleCommand` 整段替换为：

```js
// 单聊屏蔽的群语义指令（单聊无「群」，这些指令无意义）
const GROUP_ONLY_INTENTS = new Set([
  'bind', 'bind_usage', 'unbind', 'chat_hotels', 'switch',
]);

// 单聊命令派生帮助文案（人视角）
function singleHelpText() {
  return [
    '**🤖 酒店助手 · 个人版**',
    '',
    '📊 **查询**',
    '- 全部门店 — 一次看所有门店今日情况',
    '- 概览 / 价格 / 未来 / 库存 / 竞对 — 单店明细',
    '- 告警 — 最近预警',
    '- 建议 — AI 定价建议',
    '- 我的酒店 — 门店列表',
    '',
    '💡 门店群内可用「绑定 / 切换」等群指令',
  ].join('\n');
}

async function handleSingleCommand(raw, identity, deps) {
  const text = String(raw || '').trim();

  // 「全部门店概览」优先：别名较长，不会与「概览」冲突
  if (/全部门店|所有门店|门店概览|全部门店/.test(text)) {
    if (typeof deps.listAllHotelsOverview !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const rows = await deps.listAllHotelsOverview(identity.userId) || [];
    if (!rows.length) return { kind: 'reply', content: '你还没有监控中的门店。' };
    const lines = [`**📊 我的门店概览**（${rows.length} 家）`];
    for (const r of rows) {
      const price = r.minPrice != null ? `¥${Math.round(r.minPrice)}` : '—';
      const sold = r.soldOutRate != null ? ` ｜ 售罄率 ${Math.round(r.soldOutRate)}%` : '';
      const alert = r.alertCount > 0 ? ` ｜ 🔴 ${r.alertCount} 条告警` : ' ｜ —';
      lines.push(`- ${r.hotelName}：最低 ${price}${sold}${alert}`);
    }
    return { kind: 'reply', content: lines.join('\n') };
  }

  const { intent } = parseIntent(text);

  if (intent === 'help' || intent === 'unknown') {
    return { kind: 'reply', content: singleHelpText() };
  }
  // 群语义指令在单聊屏蔽
  if (GROUP_ONLY_INTENTS.has(intent)) {
    return { kind: 'reply', content: '该指令需在门店群里使用（@机器人 发送）。' };
  }

  // 其余按单店指令处理：用该账号第一家活跃酒店作为默认查询对象
  const hotels = typeof deps.listUserHotels === 'function'
    ? await deps.listUserHotels(identity.userId) : [];
  if (!hotels.length) {
    return { kind: 'reply', content: '你还没有监控中的门店，请先在 App 添加酒店。' };
  }
  const target = hotels[0];

  switch (intent) {
    case 'price':
    case 'stock': {
      const p = await deps.getTodayPrice(identity.userId, target.hotelId);
      return { kind: 'reply', content: fmtPriceBlock(p, { hotelName: target.hotelName }) };
    }
    case 'future': {
      const f = await deps.getFuturePrices(identity.userId, target.hotelId, 7);
      return { kind: 'reply', content: fmtFutureBlock(f, { hotelName: target.hotelName }, 7) };
    }
    case 'competitor': {
      const c = await deps.getCompetitorCompare(identity.userId, target.hotelId);
      return { kind: 'reply', content: fmtCompetitorBlock(c, { hotelName: target.hotelName }) };
    }
    case 'advice': {
      const a = await deps.getAdvice(identity.userId, target.hotelId);
      return { kind: 'reply', content: fmtAdviceBlock(a, { hotelName: target.hotelName }) };
    }
    case 'alerts': {
      const alerts = await deps.getRecentAlerts(identity.userId, target.hotelId, 5);
      return { kind: 'reply', content: fmtAlertsBlock(alerts, { hotelName: target.hotelName }) };
    }
    case 'myhotels': {
      const list = typeof deps.listUserHotels === 'function' ? await deps.listUserHotels(identity.userId) : [];
      return { kind: 'reply', content: fmtMyHotels(list) };
    }
    case 'overview': {
      const o = typeof deps.getOverview === 'function' ? await deps.getOverview(identity.userId, target.hotelId) : null;
      return { kind: 'reply', content: fmtOverviewBlock(o, { hotelName: target.hotelName }) };
    }
    default:
      return { kind: 'reply', content: singleHelpText() };
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: PASS（7 tests）

- [ ] **Step 5: 在 catalog 登记新意图**

修改 `backend/src/aibot/catalog.mjs`，在 `INTENTS` 数组内（`myhotels` 条目之后）插入：

```js
  {
    key: 'all_hotels',
    group: 'query',
    label: '全部门店',
    usage: '全部门店',
    aliases: ['全部门店', '所有门店', '门店概览', '全部门店'],
    desc: '一次查看所有门店',
    implemented: true,
  },
```

并把 `backend/src/aibot/commandRouter.mjs` 的 `HANDLED_INTENT_KEYS`（`:15`）追加一行 `'all_hotels',`。

- [ ] **Step 6: 运行 catalog 一致性测试**

Run: `cd backend && node --test test/aibotCatalog.test.mjs`
Expected: PASS（含「声明 implemented 的意图必须有路由处理」）

- [ ] **Step 7: 提交**

```bash
git add backend/src/aibot/commandRouter.mjs backend/src/aibot/catalog.mjs backend/test/aibotSingleChat.test.mjs
git commit -m "feat(aibot): 单聊指令集与全部门店概览"
```

---

## Task 5: 单聊内配对（口令）

**Files:**
- Modify: `backend/src/aibot/commandRouter.mjs`（`handleSingleChat` 未配对分支）
- Modify: `backend/src/aibot/daemon.mjs`（`findPendingIdentityByCode`）
- Test: `backend/test/aibotSingleChat.test.mjs`（追加）

- [ ] **Step 1: 写失败测试**

在 `backend/test/aibotSingleChat.test.mjs` 追加：

```js
describe('单聊内配对', () => {
  it('发送合法口令且校验通过 → 配对成功', async () => {
    let activated = null;
    const deps = {
      findIdentity: async () => null,
      findPendingIdentityByCode: async (botId, hash) => ({ _id: 'id1', identityCodeHash: hash, identityCodeExpireAt: new Date(Date.now() + 60000) }),
      activateIdentity: async (id, userid) => { activated = { id, userid }; return true; },
    };
    const out = await handleSingleChat(singleFrame('HR-ABC123'), deps);
    assert.match(out.content, /配对成功/);
    assert.equal(activated.userid, 'zhangsan');
  });

  it('口令无效 → 提示重新生成', async () => {
    const deps = {
      findIdentity: async () => null,
      findPendingIdentityByCode: async () => null,
    };
    const out = await handleSingleChat(singleFrame('HR-ZZZZZZ'), deps);
    assert.match(out.content, /口令无效|重新生成/);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: FAIL —— 收到的是冷启动引导，未匹配 `/配对成功/`

- [ ] **Step 3: 实现配对**

修改 `backend/src/aibot/commandRouter.mjs` 的 `handleSingleChat`，把「未配对:冷启动引导」那段替换为：

```js
    // 未配对:先尝试口令配对,再回落冷启动引导
    const normalized = normalizeBindingCode(raw);
    if (normalized) {
      const hash = hashBindingCode(normalized);
      const pending = typeof deps.findPendingIdentityByCode === 'function'
        ? await deps.findPendingIdentityByCode(frameInfo.botId, hash)
        : null;
      if (pending && isBindingCodeValid(pending, normalized)) {
        await deps.activateIdentity(pending._id, userid);
        return {
          kind: 'reply',
          content: [
            '✅ 配对成功！',
            '现在你可以直接问我：',
            '- 「全部门店」看所有门店今日情况',
            '- 「告警」看最近预警',
            '- 「建议」获取 AI 定价建议',
          ].join('\n'),
        };
      }
      return { kind: 'reply', content: '口令无效或已过期，请在 App 重新生成后再发给我。' };
    }
    return { kind: 'reply', content: SINGLE_PAIR_GUIDE };
```

同时把顶部 import 改为完整口令工具集：

```js
import { isBindingCodeValid, normalizeBindingCode, hashBindingCode } from './bindingCode.mjs';
```

- [ ] **Step 4: 在 daemon 补 `findPendingIdentityByCode`**

修改 `backend/src/aibot/daemon.mjs`，在 Task 2 插入的 `touchIdentity` 之后追加：

```js
    // 按口令哈希找待配对身份(先解析 botId → botRef)
    findPendingIdentityByCode: async (botId, codeHash) => {
      const bot = botId ? await AibotBot.findOne({ botId }).select('_id').lean() : null;
      if (!bot) return null;
      return AibotIdentity.findOne({
        botRef: bot._id,
        status: 'pending',
        identityCodeHash: codeHash,
      }).select('+identityCodeHash +identityCodeExpireAt').lean();
    },
```

- [ ] **Step 5: 运行测试确认通过**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: PASS（9 tests）

- [ ] **Step 6: 提交**

```bash
git add backend/src/aibot/commandRouter.mjs backend/src/aibot/daemon.mjs backend/test/aibotSingleChat.test.mjs
git commit -m "feat(aibot): 支持单聊内口令配对"
```

---

## Task 6: 后端 identity API

**Files:**
- Modify: `backend/src/routes/aibot.mjs`
- Test: `backend/test/aibotSingleChat.test.mjs`（API 部分可放 `backend/test/aibotRoutes.test.mjs`）

- [ ] **Step 1: 写失败测试**

在 `backend/test/aibotSingleChat.test.mjs` 追加（用注入模型，不连真库）：

```js
describe('identity API 契约', () => {
  it('identity 路由模块导出的处理器存在', async () => {
    const mod = await import('../src/routes/aibot.mjs');
    assert.ok(mod.default, 'router 默认导出存在');
    // 通过 router.stack 检查三个路径已注册
    const paths = mod.default.stack
      .filter((l) => l.route)
      .map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
    assert.ok(paths.some((p) => p === 'POST /identity/code'), `缺少 POST /identity/code，实际: ${paths.join(', ')}`);
    assert.ok(paths.some((p) => p === 'GET /identities'));
    assert.ok(paths.some((p) => p === 'DELETE /identities/:id'));
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend && node --test test/aibotSingleChat.test.mjs`
Expected: FAIL —— 缺少 `POST /identity/code`

- [ ] **Step 3: 实现 API**

修改 `backend/src/routes/aibot.mjs`：在 `router.delete('/bindings/:id', ...)` 之后、`export default router;` 之前插入：

```js
// ---- 单聊身份配对（人视角）----
// 生成配对口令:用户在 H5 生成,在企微私聊机器人时发送。
router.post('/identity/code', authenticate, async (req, res, next) => {
  try {
    const { botId } = req.body || {};
    if (!botId) return res.status(400).json({ error: '请选择机器人' });
    const bot = await AibotBot.findOne({ botId }).select('_id').lean();
    if (!bot) return res.status(404).json({ error: '机器人不存在' });

    const code = generateBindingCode();
    const hash = hashBindingCode(code);
    const expireAt = new Date(Date.now() + BINDING_CODE_TTL_MS);

    // 该账号在该机器人下的身份:pending 存在则复用,active 则拒绝(已配对)
    const existing = await AibotIdentity.findOne({
      userId: req.user._id,
      botRef: bot._id,
    }).select('+identityCodeHash +identityCodeExpireAt');

    if (existing && existing.status === 'active') {
      return res.status(409).json({ error: '你的企微账号已配对，如需更换请先解绑' });
    }
    if (existing) {
      await AibotIdentity.updateOne(
        { _id: existing._id },
        { $set: { identityCodeHash: hash, identityCodeExpireAt: expireAt } },
      );
    } else {
      await AibotIdentity.create({
        userId: req.user._id,
        botRef: bot._id,
        wecomUserid: '',
        status: 'pending',
        identityCodeHash: hash,
        identityCodeExpireAt: expireAt,
      });
    }
    res.json({ code, expireAt });
  } catch (err) {
    next(err);
  }
});

// 查看本人已配对身份
router.get('/identities', authenticate, async (req, res, next) => {
  try {
    const list = await AibotIdentity.find({ userId: req.user._id }).sort({ createdAt: -1 });
    res.json({
      identities: list.map((i) => ({
        id: String(i._id),
        botRef: String(i.botRef || ''),
        wecomUserid: i.wecomUserid || '',
        label: i.label || '',
        status: i.status,
        boundAt: i.boundAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// 解绑身份
router.delete('/identities/:id', authenticate, async (req, res, next) => {
  try {
    const r = await AibotIdentity.deleteOne({ _id: req.params.id, userId: req.user._id });
    if (!r.deletedCount) return res.status(404).json({ error: '身份不存在' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
```

并在文件顶部 import 区追加：

```js
import AibotIdentity from '../models/AibotIdentity.mjs';
import { generateBindingCode, hashBindingCode, BINDING_CODE_TTL_MS } from '../aibot/bindingCode.mjs';
```

> 注意：`POST /identity/code` 的 `wecomUserid: ''` 在创建 pending 时会命中 `{botRef,wecomUserid}` 唯一索引（多个 pending 都是空串会冲突）。**因此模型里 pending 态的 `wecomUserid` 需要允许为空且不参与唯一约束** —— 见 Step 4。

- [ ] **Step 4: 修正模型唯一索引（半唯一）**

修改 `backend/src/models/AibotIdentity.mjs`，把唯一索引改为**带条件**（仅 active 参与唯一）：

```js
// 唯一索引只约束 active 身份:同一机器人下一个企微成员只配一个账号。
// pending 态 wecomUserid 为空串,不参与唯一(允许多个用户同时持有待配对口令)。
identitySchema.index(
  { botRef: 1, wecomUserid: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } },
);
```

并同步更新 Task 1 的测试：把「同一机器人下同一 wecomUserid 不可重复」用例改为**先置 active 再重复创建**：

```js
  it('同一机器人下同一 wecomUserid 的 active 身份不可重复', async () => {
    const botRef = new mongoose.Types.ObjectId();
    await AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: 'dup', status: 'active' });
    await assert.rejects(
      () => AibotIdentity.create({ userId: new mongoose.Types.ObjectId(), botRef, wecomUserid: 'dup', status: 'active' }),
      (err) => err.code === 11000,
    );
  });
```

- [ ] **Step 5: 运行测试确认通过**

Run: `cd backend && node --test test/aibotIdentityModel.test.mjs && node --test test/aibotSingleChat.test.mjs`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add backend/src/routes/aibot.mjs backend/src/models/AibotIdentity.mjs backend/test/aibotIdentityModel.test.mjs backend/test/aibotSingleChat.test.mjs
git commit -m "feat(aibot): 单聊身份 API 与条件唯一索引"
```

---

## Task 7: H5 配对入口

**Files:**
- Modify: `frontend-h5/src/services/aibot.ts`
- Modify: `frontend-h5/src/pages/RobotNotice.vue`
- Test: `frontend-h5/tests/aibotSinglePair.test.mjs`

- [ ] **Step 1: 写失败测试（源码断言契约测试）**

创建 `frontend-h5/tests/aibotSinglePair.test.mjs`：

```js
// 源码断言:单聊配对入口存在且调用正确 API。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

describe('H5 单聊配对入口', () => {
  it('aibot.ts 暴露配对口令 API', () => {
    const s = read('src/services/aibot.ts');
    assert.match(s, /identity\/code/, '缺少 identity/code 调用');
    assert.match(s, /generateIdentityCode|getIdentities|deleteIdentity/);
  });

  it('RobotNotice.vue 含「单聊配对」卡片与口令展示', () => {
    const s = read('src/pages/RobotNotice.vue');
    assert.match(s, /单聊配对/, '缺少单聊配对卡片');
    assert.match(s, /generateIdentityCode/);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd frontend-h5 && node --test tests/aibotSinglePair.test.mjs`
Expected: FAIL —— 未匹配 `identity/code`

- [ ] **Step 3: 实现 API 封装**

修改 `frontend-h5/src/services/aibot.ts`，追加：

```ts
// ---- 单聊身份配对（人视角）----
export async function generateIdentityCode(botId: string): Promise<{ code: string; expireAt: string }> {
  const { data } = await http.post('/aibot/identity/code', { botId })
  return data
}

export async function getIdentities(): Promise<{ identities: any[] }> {
  const { data } = await http.get('/aibot/identities')
  return data
}

export async function deleteIdentity(id: string): Promise<void> {
  await http.delete(`/aibot/identities/${id}`)
}
```

> 若 `aibot.ts` 的 http 客户端变量名不是 `http`，按该文件现有 import 与调用风格对齐（例如 `import { http } from './http'`）。

- [ ] **Step 4: 实现 H5 卡片**

修改 `frontend-h5/src/pages/RobotNotice.vue`：

(a) 在「群内交互机器人」卡片（`<div class="card">` 约 `:79`）之前插入新卡片：

```vue
    <!-- 单聊配对（人视角） -->
    <div class="card">
      <div class="card-head">
        <div class="section-title">单聊配对</div>
      </div>
      <div class="section-hint small">
        在企微里直接私聊机器人（如「酒店助手」），即可用个人视角查看你全部监控门店。
      </div>
      <template v-if="identities.length">
        <div v-for="idn in identities" :key="idn.id" class="bot-row">
          <div class="bot-main">
            <div class="bot-name">✅ 已配对{{ idn.label ? ' · ' + idn.label : '' }}</div>
            <div class="bot-err" v-if="idn.status !== 'active'">待完成配对</div>
          </div>
          <van-button size="mini" plain type="danger" @click="removeIdentity(idn)">解绑</van-button>
        </div>
      </template>
      <van-button v-else block type="primary" size="small" plain style="margin-top: 8px" @click="openIdentityPair">
        生成配对口令
      </van-button>
    </div>
```

(b) 在口令弹窗（现有「绑定口令」弹窗 `:182-200`）之后追加身份口令弹窗：

```vue
    <!-- 弹窗: 单聊配对口令 -->
    <van-popup v-model:show="identityState.show" position="bottom" round>
      <div class="popup-title">单聊配对口令</div>
      <div class="helper-text">在企微私聊机器人，把下面口令发给我即可完成配对。</div>
      <div class="code-exp" v-if="identityState.expireAt">有效期至 {{ identityState.expireText }}</div>
      <div class="cmd-copy-card" @click="copyIdentityCode">
        <span class="cmd-code">{{ identityState.code }}</span>
      </div>
    </van-popup>
```

(c) script 内追加状态与逻辑（跟随文件现有 `reactive`/`showToast` 风格）：

```js
import { generateIdentityCode, getIdentities, deleteIdentity } from '../services/aibot'

const identities = ref([])
const identityState = reactive({ show: false, code: '', expireAt: '', expireText: '' })

async function loadIdentities() {
  try {
    const r = await getIdentities()
    identities.value = r.identities || []
  } catch { identities.value = [] }
}

async function openIdentityPair() {
  const bot = bots.value[0] || sharedBots.value[0]
  if (!bot) { showToast('请先添加或选择一个机器人'); return }
  try {
    const r = await generateIdentityCode(bot.botId)
    identityState.code = r.code
    identityState.expireAt = r.expireAt
    identityState.expireText = new Date(r.expireAt).toLocaleString('zh-CN', { hour12: false })
    identityState.show = true
    await loadIdentities()
  } catch (e) {
    showToast(e?.response?.data?.error || '生成失败')
  }
}

function copyIdentityCode() {
  copyText(identityState.code) // 复用文件内已有复制工具
  showToast('已复制口令')
}

async function removeIdentity(idn) {
  try {
    await deleteIdentity(idn.id)
    showToast('已解绑')
    await loadIdentities()
  } catch { showToast('解绑失败') }
}

onMounted(loadIdentities)
```

> 若无 `copyText` 工具，复用该文件口令弹窗现有的复制实现（`RobotNotice.vue:190` 附近的 `copyCode`）。

- [ ] **Step 5: 运行测试确认通过**

Run: `cd frontend-h5 && node --test tests/aibotSinglePair.test.mjs`
Expected: PASS（2 tests）

- [ ] **Step 6: 构建并同步产物**

```bash
cd frontend-h5 && npm run build && rm -rf ../backend/public/assets ../backend/public/index.html && cp -r dist/* ../backend/public/
```

- [ ] **Step 7: 提交**

```bash
git add frontend-h5/src/services/aibot.ts frontend-h5/src/pages/RobotNotice.vue frontend-h5/tests/aibotSinglePair.test.mjs
git add frontend-h5/dist backend/public
git commit -m "feat(h5): 单聊配对入口"
```

---

## Task 8: 全量回归与部署

**Files:** 无新增

- [ ] **Step 1: 后端全量回归**

Run: `cd backend && node --test --test-concurrency=1 test/*.test.mjs`
Expected: 全部 PASS，0 fail（串行避免 mongodb-memory-server 端口竞争）

- [ ] **Step 2: 前端全量回归**

Run: `cd frontend-h5 && npm test`
Expected: 全部 PASS

- [ ] **Step 3: 重新加载进程**

Run: `npx pm2 reload hotelradar-backend && npx pm2 reload hotelradar-aibot`
Expected: 两个进程 online

- [ ] **Step 4: 真机验证**

用企微账号私聊「酒店助手」→ 应收到冷启动引导 → H5 生成口令 → 私聊发送口令 → 收到「配对成功」→ 发送「全部门店」→ 收到门店概览。

- [ ] **Step 5: 提交（如需）**

```bash
git status --short
# 确认无遗漏，且排除 backend/data/city-codes.json
```

---

## 自审记录

**1. Spec 覆盖检查**
| Spec 章节 | 对应 Task |
|---|---|
| §三 AibotIdentity 模型 | Task 1 |
| §三 索引注册 | Task 1 Step 5 |
| §四.1 单聊放行 | Task 3 |
| §四.2 单聊回复路径 | Task 3（不变更 replyStream，沿用群路径） |
| §四.3 单聊分支逻辑 | Task 3 + Task 4 + Task 5 |
| §五.1 冷启动 A2 | Task 3 |
| §五.2 单聊指令集 | Task 4 |
| §五.3 catalog 同步 | Task 4 Step 5-6 |
| §六 配对流程 | Task 5 |
| §七.1 API | Task 6 |
| §七.2 H5 | Task 7 |
| §八 安全边界 | Task 6 Step 4（条件唯一索引）+ Task 1 测试 |
| §十 验收标准 | Task 8 |

**2. 占位符扫描**：无 TBD/TODO。Task 3 Step 3(d) 的占位 `handleSingleCommand` 是**显式的临时实现**，且 Task 4 Step 3 给出完整替换代码 —— 非计划缺陷。

**3. 类型一致性**：`findIdentity(botId, wecomUserid)`、`activateIdentity(identityId, wecomUserid)`、`listAllHotelsOverview(userId)`、`findPendingIdentityByCode(botId, codeHash)` 在 Task 2/5 定义，Task 3/4/5 使用，签名一致。`identityCodeHash`/`identityCodeExpireAt` 字段名在模型与 API 间一致。

**发现的偏差并已修正**：Task 6 Step 4 —— 原设计 `{botRef,wecomUserid}` 无条件唯一会导致多个 pending（`wecomUserid: ''`）冲突，已改为 `partialFilterExpression: { status: 'active' }`，并同步修正 Task 1 测试。

---

## Execution Handoff

计划已保存到 `docs/superpowers/plans/2026-10-03-aibot-single-chat.md`。两种执行方式：

1. **Subagent 驱动（推荐）** —— 每个 Task 派一个新 subagent，Task 之间我审查，迭代快
2. **本会话内执行** —— 按 executing-plans 批量执行 + 检查点

选哪种？