# 酒店选择器与文案统一 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将首页多酒店标签切换器改为移动端底部弹层选择器，并把用户侧“认领/加入监控”统一为“添加我的酒店”，同时修正底部菜单、后台日志标签和后端成功提示。

**Architecture:** 首页继续复用 `claimedHotels`、`currentHotelId`、`switchHotel` 和现有详情接口，只替换多店选择 UI，不新增接口或数据结构。文案修改按用户动作、系统能力、后台技术语义三类精确处理；路由仅补充 `RouteRecordRaw[]` 类型，不改变行为。

**Tech Stack:** Vue 3 `<script setup>`、TypeScript、Vant `van-popup`、Vue Router 4、Node.js `node:test`、Express、Vite。

---

## 文件职责与修改映射

- `frontend-h5/src/pages/Home.vue`：多店选择器、底部弹层、首页添加酒店文案。
- `frontend-h5/src/pages/Search.vue`：搜索结果添加按钮与成功/失败提示。
- `frontend-h5/src/pages/MonitorList.vue`：空状态文案。
- `frontend-h5/src/pages/Analytics.vue`：空状态与按钮文案。
- `frontend-h5/src/pages/Competitors.vue`：无酒店空状态文案。
- `frontend-h5/src/components/CompetitorStrip.vue`：竞争圈无数据说明。
- `frontend-h5/src/App.vue`：底部菜单“我的酒店”。
- `frontend-h5/src/router/index.ts`：明确 `RouteRecordRaw[]` 类型。
- `frontend-h5/tests/homeCockpit.test.mjs`：选择器三态与竞态保护断言。
- `frontend-h5/tests/hotelCopy.test.mjs`：跨页面用户文案和底部菜单断言。
- `backend/src/routes/hotels.mjs`：添加成功提示。
- `backend/test/hotelCopy.test.mjs`：后端成功文案与 action 稳定性断言。
- `admin/src/views/Logs.vue`：操作日志展示标签。
- `docs/API_GUIDE.md`：接口说明改成“添加我的酒店”。

---

### Task 1: 用失败测试锁定选择器和统一文案

**Files:**
- Modify: `frontend-h5/tests/homeCockpit.test.mjs`
- Create: `frontend-h5/tests/hotelCopy.test.mjs`
- Create: `backend/test/hotelCopy.test.mjs`

- [ ] **Step 1: 将首页多店测试改为底部选择器约定**

把原“chips”断言替换为：

```js
it('uses a bottom-sheet selector for multiple hotels', () => {
  assert.ok(homeSource.includes('claimedHotels.length > 1'));
  assert.ok(homeSource.includes('当前酒店'));
  assert.ok(homeSource.includes('选择我的酒店'));
  assert.ok(homeSource.includes('van-popup'));
  assert.ok(homeSource.includes('showHotelSelector'));
  assert.ok(homeSource.includes('selectHotel'));
  assert.equal(homeSource.includes('hotel-chips'), false);
});

it('keeps the selector hidden for a single hotel', () => {
  assert.ok(homeSource.includes('v-if="claimedHotels.length > 1"'));
});
```

保留已有 `requestedHotelId` 竞态保护断言。

- [ ] **Step 2: 新建前端统一文案测试**

创建 `frontend-h5/tests/hotelCopy.test.mjs`：

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sources = {
  home: read('../src/pages/Home.vue'),
  search: read('../src/pages/Search.vue'),
  monitors: read('../src/pages/MonitorList.vue'),
  analytics: read('../src/pages/Analytics.vue'),
  competitors: read('../src/pages/Competitors.vue'),
  strip: read('../src/components/CompetitorStrip.vue'),
  app: read('../src/App.vue'),
};

const userFacing = Object.values(sources).join('\n');

describe('hotel add copy', () => {
  it('uses add-my-hotel copy across user-facing pages', () => {
    assert.ok(sources.home.includes('添加你的酒店，开启价格监控'));
    assert.ok(sources.home.includes('添加我的酒店'));
    assert.ok(sources.home.includes('添加其他酒店'));
    assert.ok(sources.search.includes('添加为我的酒店'));
    assert.ok(sources.search.includes('酒店添加成功，接下来可以设置竞争圈。'));
  });

  it('removes legacy claim and join-monitor actions from H5', () => {
    for (const legacy of ['立即认领', '认领酒店', '去认领酒店', '加入监控']) {
      assert.equal(userFacing.includes(legacy), false, `仍存在旧文案：${legacy}`);
    }
  });

  it('labels the bottom navigation as 我的酒店', () => {
    assert.ok(sources.app.includes('<van-tabbar-item to="/monitors">我的酒店</van-tabbar-item>'));
    assert.equal(sources.app.includes('>监控列表</van-tabbar-item>'), false);
  });
});
```

- [ ] **Step 3: 新建后端/Admin 文案测试**

创建 `backend/test/hotelCopy.test.mjs`：

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const hotelsSource = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');
const adminLogsSource = readFileSync(new URL('../../admin/src/views/Logs.vue', import.meta.url), 'utf8');

describe('hotel add copy contract', () => {
  it('returns the unified success message without changing the action code', () => {
    assert.ok(hotelsSource.includes('酒店添加成功，接下来可以设置竞争圈。'));
    assert.ok(hotelsSource.includes("opLog('monitor.add'"));
  });

  it('uses 添加酒店 as the admin display label', () => {
    assert.ok(adminLogsSource.includes('label="添加酒店" value="monitor.add"'));
    assert.ok(adminLogsSource.includes("'monitor.add': '添加酒店'"));
  });
});
```

- [ ] **Step 4: 运行测试，确认处于 RED**

Run:

```bash
cd frontend-h5 && npm test
cd ../backend && npm test
```

Expected:

- H5 测试因缺少 `showHotelSelector`、`添加我的酒店` 和底部“我的酒店”失败；
- Backend 测试因旧成功消息和旧 Admin label 失败；
- 不允许出现测试脚本本身语法错误。

- [ ] **Step 5: 提交失败测试**

```bash
git add frontend-h5/tests/homeCockpit.test.mjs frontend-h5/tests/hotelCopy.test.mjs backend/test/hotelCopy.test.mjs
git commit -m "test: lock hotel selector and add-hotel copy"
```

---

### Task 2: 实现首页底部酒店选择器

**Files:**
- Modify: `frontend-h5/src/pages/Home.vue`
- Test: `frontend-h5/tests/homeCockpit.test.mjs`

- [ ] **Step 1: 用选择框替换横向 chips**

在状态条后加入：

```vue
<div v-if="claimedHotels.length > 1" class="hotel-selector-wrap">
  <div class="selector-label">当前酒店</div>
  <button class="hotel-selector" type="button" @click="showHotelSelector = true">
    <span class="selector-name">{{ currentHotel?.name || '选择酒店' }}</span>
    <span class="selector-arrow">⌄</span>
  </button>
</div>
```

删除 `.hotel-chips` 和 `.chip` 模板。

- [ ] **Step 2: 增加底部选择面板**

在驾驶舱模板尾部加入：

```vue
<van-popup v-model:show="showHotelSelector" position="bottom" round :style="{ maxHeight: '64%' }">
  <div class="hotel-picker">
    <div class="picker-head">
      <div class="picker-title">选择我的酒店</div>
      <button class="picker-close" type="button" @click="showHotelSelector = false">关闭</button>
    </div>
    <button
      v-for="hotel in claimedHotels"
      :key="hotel.hotelId"
      type="button"
      class="picker-row"
      :class="{ selected: String(hotel.hotelId) === currentHotelId }"
      @click="selectHotel(String(hotel.hotelId))"
    >
      <span class="picker-copy">
        <span class="picker-name">{{ hotel.name }}</span>
        <span v-if="hotelMeta(hotel)" class="picker-meta">{{ hotelMeta(hotel) }}</span>
      </span>
      <span v-if="String(hotel.hotelId) === currentHotelId" class="picker-check">✓</span>
    </button>
  </div>
</van-popup>
```

- [ ] **Step 3: 增加选择器状态和辅助函数**

在 `<script setup>` 中加入：

```ts
const showHotelSelector = ref(false)

function providerLabel(providerId?: string) {
  return providerId === 'huazhu' ? '华住' : '锦江'
}

function hotelMeta(hotel: any) {
  const location = String(hotel?.city || hotel?.brand || '').trim()
  return [providerLabel(hotel?.providerId), location].filter(Boolean).join(' · ')
}

function selectHotel(id: string) {
  showHotelSelector.value = false
  switchHotel(id)
}
```

保留现有 `switchHotel`、`currentDetail.value = null` 和 `requestedHotelId` 校验。

- [ ] **Step 4: 增加移动端样式并删除 chips 样式**

实现以下样式职责：

```css
.hotel-selector-wrap { display: grid; gap: 6px; margin-bottom: 12px; }
.selector-label { padding-left: 2px; font-size: 12px; color: var(--text-muted); }
.hotel-selector { width: 100%; display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; border: 1px solid var(--surface-border); border-radius: 12px; background: var(--surface-elevated); color: var(--text-strong); }
.selector-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 700; }
.selector-arrow { flex-shrink: 0; color: var(--text-muted); }
.hotel-picker { padding: 8px 16px calc(18px + env(safe-area-inset-bottom)); overflow-y: auto; }
.picker-head { position: sticky; top: 0; display: flex; justify-content: space-between; align-items: center; padding: 10px 0; background: var(--surface-elevated); }
.picker-row { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 13px 10px; border: 0; border-bottom: 1px solid var(--surface-border); background: transparent; text-align: left; }
.picker-row.selected { background: rgba(25, 137, 250, 0.08); }
.picker-copy { display: grid; gap: 4px; min-width: 0; }
.picker-name { color: var(--text-strong); font-size: 14px; font-weight: 700; }
.picker-meta { color: var(--text-muted); font-size: 12px; }
.picker-check { color: var(--accent-primary); font-size: 18px; }
```

- [ ] **Step 5: 运行首页测试，确认 GREEN**

Run:

```bash
cd frontend-h5 && node --test tests/homeCockpit.test.mjs
```

Expected: 首页驾驶舱与选择器测试全部 PASS。

- [ ] **Step 6: 提交选择器实现**

```bash
git add frontend-h5/src/pages/Home.vue frontend-h5/tests/homeCockpit.test.mjs
git commit -m "feat: replace hotel chips with bottom-sheet selector"
```

---

### Task 3: 统一 H5 文案、底部菜单和路由类型

**Files:**
- Modify: `frontend-h5/src/pages/Home.vue`
- Modify: `frontend-h5/src/pages/Search.vue`
- Modify: `frontend-h5/src/pages/MonitorList.vue`
- Modify: `frontend-h5/src/pages/Analytics.vue`
- Modify: `frontend-h5/src/pages/Competitors.vue`
- Modify: `frontend-h5/src/components/CompetitorStrip.vue`
- Modify: `frontend-h5/src/App.vue`
- Modify: `frontend-h5/src/router/index.ts`
- Test: `frontend-h5/tests/hotelCopy.test.mjs`

- [ ] **Step 1: 替换首页文案**

在 `Home.vue` 使用：

```vue
<div class="claim-title">添加你的酒店，开启价格监控</div>
<div class="claim-sub">添加酒店后，系统将自动采集价格、库存，并为你建立竞争圈。</div>
<van-button type="primary" block @click="goSearchPage">添加我的酒店</van-button>
```

多店入口：

```vue
<van-button size="small" plain type="primary" @click="goSearchPage">+ 添加其他酒店</van-button>
```

- [ ] **Step 2: 替换搜索页动作与提示**

在 `Search.vue` 使用：

```vue
<van-button v-else size="small" type="primary" @click="add(item)">添加为我的酒店</van-button>
```

成功与失败提示：

```ts
showToast('酒店添加成功，接下来可以设置竞争圈。')
// catch 中
after: showToast(e.message || '添加失败')
```

- [ ] **Step 3: 替换其余 H5 空状态**

使用以下精确文案：

```text
MonitorList.vue: 还没有添加酒店
Analytics.vue: 还没有添加酒店，请先添加酒店开始监控
Analytics.vue 按钮: 添加我的酒店
Competitors.vue: 请先添加酒店
CompetitorStrip.vue: 尚无竞争圈数据，添加酒店后会自动按同集团就近建立竞争圈
```

- [ ] **Step 4: 修改底部菜单**

在 `App.vue`：

```vue
<van-tabbar-item to="/monitors">我的酒店</van-tabbar-item>
```

其余四项保持不变。

- [ ] **Step 5: 修复路由数组类型**

在 `frontend-h5/src/router/index.ts`：

```ts
import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  // 原路由内容不变
]
```

- [ ] **Step 6: 运行 H5 测试、构建与路由诊断**

Run:

```bash
cd frontend-h5
npm test
npx vite build
```

Expected: 全部测试 PASS，Vite build exit 0。

再对以下路径运行 LSP error 诊断：

```text
frontend-h5/src/router/index.ts
frontend-h5/src/pages/Home.vue
frontend-h5/src/pages/Search.vue
frontend-h5/src/App.vue
```

Expected: 0 errors，原 `RouteRecordRaw[]` TS2322 消失。

- [ ] **Step 7: 提交 H5 文案和类型修复**

```bash
git add frontend-h5/src frontend-h5/tests/hotelCopy.test.mjs
git commit -m "feat: unify add-my-hotel copy across H5"
```

---

### Task 4: 同步 Backend、Admin 和 API 文档

**Files:**
- Modify: `backend/src/routes/hotels.mjs`
- Modify: `admin/src/views/Logs.vue`
- Modify: `docs/API_GUIDE.md`
- Test: `backend/test/hotelCopy.test.mjs`

- [ ] **Step 1: 修改后端成功提示但保留 action**

在 `backend/src/routes/hotels.mjs` 保持：

```js
opLog('monitor.add', (req) => ({
  target: req.body.name || req.body.hotelId,
  hotelId: req.body.hotelId,
}))
```

把成功响应改为：

```js
res.json({
  ok: true,
  item,
  nearbyCandidates,
  message: '酒店添加成功，接下来可以设置竞争圈。',
});
```

- [ ] **Step 2: 修改 Admin 操作日志展示标签**

在 `admin/src/views/Logs.vue`：

```vue
<el-option label="添加酒店" value="monitor.add" />
```

以及：

```js
const ACTION_LABELS = {
  'monitor.add': '添加酒店',
  'monitor.remove': '移除酒店',
  // 其余映射不变
}
```

- [ ] **Step 3: 更新 API Guide**

在 `docs/API_GUIDE.md` 使用：

```markdown
### 2.3 我的酒店列表（用户添加的酒店）

> 语义说明：`MonitorList` 集合表示用户添加的“我的酒店”；每条记录内嵌 `competitorHotels[]` 为其竞争圈。

### 2.4 添加我的酒店
```

不修改接口路径 `POST /api/hotels/monitor`。

- [ ] **Step 4: 运行后端与 Admin 验证**

Run:

```bash
cd backend && npm test
cd ../admin && npm test
npx vite build
```

Expected: Backend 全量测试 0 fail；Admin 测试 0 fail；Admin build exit 0。

- [ ] **Step 5: 提交跨端同步**

```bash
git add backend/src/routes/hotels.mjs backend/test/hotelCopy.test.mjs admin/src/views/Logs.vue docs/API_GUIDE.md
git commit -m "chore: align add-hotel copy across backend and admin"
```

---

### Task 5: 真实页面验收、部署与最终检查

**Files:**
- No source changes expected

- [ ] **Step 1: 运行三端最终回归**

Run:

```bash
cd backend && npm test
cd ../frontend-h5 && npm test && npx vite build
cd ../admin && npm test && npx vite build
```

Expected: 所有测试 0 fail，两个 Vite build exit 0。

- [ ] **Step 2: 用真实双酒店测试账号验证选择器**

在 390×844 移动端视口检查：

1. 页面显示“当前酒店”选择框；
2. 点击后出现“选择我的酒店”底部面板；
3. 面板显示两家酒店名称和集团/城市；
4. 当前酒店有 ✓；
5. 点击另一家后面板关闭；
6. 主卡价格和竞争圈切换为新酒店；
7. 快速连续切换不会显示上一家详情；
8. 单店账号不显示选择器；
9. 未添加账号显示“添加你的酒店，开启价格监控”；
10. 底部菜单第二项显示“我的酒店”。

手测账号和产生的 MonitorList、ScrapeRecord、ScrapeJob、Alert 数据必须在验收后删除。

- [ ] **Step 3: 重启 H5 与 Backend**

```bash
PM2=/home/bttme/.local/node_modules/pm2/bin/pm2
$PM2 restart hotelradar-backend
$PM2 restart hotelradar-h5
```

记录重启前后 PID，确认两应用均为 `online`。

- [ ] **Step 4: 运行线上健康检查**

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/
curl -s http://localhost:3000/api/health
```

Expected: H5 HTTP 200；Backend 返回 `status: ok`。

- [ ] **Step 5: 检查 Git 状态和提交历史**

```bash
git diff --check
git status --short
git log --oneline -6
```

Expected: `git diff --check` 无输出；工作区无未提交业务改动；提交按测试、选择器、H5 文案、跨端文案分层记录。
