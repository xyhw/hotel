# HotelRadar v2.0 M1：导航重构 + 我的酒店瘦身 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 底部导航切换为"首页｜我的酒店｜竞争圈｜决策中心｜我的"，MonitorList+HotelDetail+Analytics 合并为两 Tab 的"我的酒店"页，竞争圈/决策中心作为新一级模块上线（本里程碑为壳+既有功能迁移，对比分析与对比预警在 M2/M3 实现）。

**Architecture:** 纯前端改造，零后端改动。新建 HotelWorkspace（我的酒店本体）、CompetitorHub（竞争圈壳，含空态引导）、DecisionHub（决策中心壳，Tab1 预警迁移旧 Alerts、Tab2 AI 建议迁移旧 Analytics 建议列表）；旧路由全部重定向，旧页面文件删除。

**Tech Stack:** Vue 3 + TypeScript、Vue Router 4、Vant 4、node --test（源码字符串断言风格）。

**权威设计：** `docs/superpowers/specs/2026-09-25-v2-reposition-design.md`

**明确边界：**
- 不改任何后端代码/API
- 不触碰两个既有 stash；不提交 city-codes 运行时缓存
- 不读取 .env
- 旧页面迁移时保留其现有接口调用（getMonitorList/getMonitorDetail/getAlerts/getAiAdviceOverview 等全部照旧）

---

## 文件结构总览

```
frontend-h5/src/
├─ App.vue                          [改] 底部导航五项
├─ router/index.ts                  [改] 新路由 + 重定向
├─ pages/
│  ├─ HotelWorkspace.vue            [新] 我的酒店页（两 Tab：概览/历史）
│  ├─ CompetitorHub.vue             [新] 竞争圈壳（空态引导 + 竞对列表占位 + 管理竞对入口）
│  ├─ DecisionHub.vue               [新] 决策中心壳（Tab1 预警 / Tab2 AI 建议）
│  ├─ MonitorList.vue               [删]
│  ├─ HotelDetail.vue               [删]（内容并入 HotelWorkspace 概览）
│  ├─ Analytics.vue                 [删]（建议列表并入 DecisionHub AI Tab）
│  ├─ AnalyticsDetail.vue           [删]（历史图表并入 HotelWorkspace 历史 Tab）
│  ├─ Alerts.vue                    [删]（列表并入 DecisionHub 预警 Tab，预警设置子页保留路由）
│  ├─ Competitors.vue               [留] 竞对管理编辑器（由 CompetitorHub 跳入）
│  └─ Home.vue                      [改] "进竞争圈"入口指向 /circle
└─ components/
   ├─ HotelHeaderCard.vue           [新] 酒店卡片（名称/价格/趋势/新鲜度 + 多店切换器复用）
   └─ HistoryTrend.vue              [新] 历史走势（迁移 AnalyticsDetail 图表逻辑）
tests/v2Navigation.test.mjs         [新] 导航与路由契约测试
```

---

### Task 1: 路由与导航契约测试（RED）

**Files:**
- Create: `frontend-h5/tests/v2Navigation.test.mjs`

- [ ] **Step 1: 写失败测试**

```js
// tests/v2Navigation.test.mjs —— 断言新导航与新路由结构（读源码字符串断言风格）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const appVue = read('../src/App.vue')
const router = read('../src/router/index.ts')

test('v2 bottom navigation has five items with competitor circle and decision hub', () => {
  for (const label of ['首页', '我的酒店', '竞争圈', '决策中心', '我的']) {
    assert.ok(appVue.includes(`>${label}</van-tabbar-item>`), `缺少导航项 ${label}`)
  }
  assert.ok(!appVue.includes('>预警</van-tabbar-item>'), '旧导航项 预警 应移除')
  assert.ok(!appVue.includes('>AI建议</van-tabbar-item>'), '旧导航项 AI建议 应移除')
})

test('v2 routes register new hub pages and redirect legacy paths', () => {
  assert.ok(router.includes(`path: '/hotel'`), '缺少 /hotel 路由')
  assert.ok(router.includes('HotelWorkspace'), '缺少 HotelWorkspace 组件引用')
  assert.ok(router.includes(`path: '/circle'`), '缺少 /circle 路由')
  assert.ok(router.includes('CompetitorHub'), '缺少 CompetitorHub 组件引用')
  assert.ok(router.includes(`path: '/decision'`), '缺少 /decision 路由')
  assert.ok(router.includes('DecisionHub'), '缺少 DecisionHub 组件引用')
  // 旧路由重定向
  assert.ok(router.includes(`{ path: '/monitors', redirect: '/hotel' }`), '/monitors 未重定向')
  assert.ok(router.includes(`{ path: '/alerts', redirect: '/decision' }`), '/alerts 未重定向')
  assert.ok(router.includes(`{ path: '/analytics', redirect: '/decision' }`), '/analytics 未重定向')
  assert.ok(router.includes(`{ path: '/competitors', redirect: '/circle' }`), '/competitors 未重定向')
})
```

- [ ] **Step 2: 运行确认 RED**

Run: `cd frontend-h5 && node --test tests/v2Navigation.test.mjs`
Expected: FAIL（缺少 /hotel、/circle、/decision 路由与组件）

- [ ] **Step 3: 提交 RED**

```bash
git add frontend-h5/tests/v2Navigation.test.mjs
git commit -m "test: lock v2 navigation and route contracts"
```

---

### Task 2: 新建三个 Hub 页面组件（GREEN 最小壳）

**Files:**
- Create: `frontend-h5/src/components/HotelHeaderCard.vue`
- Create: `frontend-h5/src/components/HistoryTrend.vue`
- Create: `frontend-h5/src/pages/HotelWorkspace.vue`
- Create: `frontend-h5/src/pages/CompetitorHub.vue`
- Create: `frontend-h5/src/pages/DecisionHub.vue`

- [ ] **Step 1: HotelHeaderCard.vue**（从 Home.vue/HotelDetail.vue 提取的酒店卡片样式范式：名称+集团城市+当前最低价+趋势箭头+数据新鲜度；多店时显示切换器占位）

```vue
<script setup lang="ts">
// 酒店头部卡片：我的酒店页顶部
defineProps<{
  hotelName: string
  hotelMeta: string        // 集团 · 城市
  minPrice: number | null
  trendPct: number | null  // 近7次变化百分比
  freshText: string        // 数据新鲜度文案
  multiHotel: boolean      // 是否多店（显示切换器）
}>()
const emit = defineEmits<{ (e: 'switch'): void }>()
</script>

<template>
  <div class="hotel-header-card">
    <div class="head-row">
      <div>
        <div class="name">{{ hotelName }}</div>
        <div class="meta">{{ hotelMeta }}</div>
      </div>
      <van-button v-if="multiHotel" size="small" plain round @click="emit('switch')">切换酒店</van-button>
    </div>
    <div class="price-row">
      <div class="price">
        <span v-if="minPrice != null" class="val">¥{{ minPrice }}</span>
        <span v-else class="val muted">暂无</span>
        <span class="label">今日最低价</span>
      </div>
      <div class="trend">
        <span v-if="trendPct != null" :class="['pill', trendPct < 0 ? 'down' : trendPct > 0 ? 'up' : 'flat']">
          {{ trendPct < 0 ? '↓' : trendPct > 0 ? '↑' : '→' }} {{ Math.abs(trendPct).toFixed(1) }}%
        </span>
        <span class="label">{{ freshText }}</span>
      </div>
    </div>
  </div>
</template>
```

- [ ] **Step 2: HistoryTrend.vue**（迁移 AnalyticsDetail.vue 的历史价格图表渲染逻辑为 props 驱动组件；具体 SVG/图表代码从 AnalyticsDetail.vue 现有实现原样迁移，props 签名如下）

```ts
// 组件契约（图表内部实现照搬 AnalyticsDetail.vue 既有模板与样式）
defineProps<{
  records: Array<{ date: string; minPrice: number | null; soldOutRate?: number | null }>
}>()
```

- [ ] **Step 3: HotelWorkspace.vue**（我的酒店页：拉取 monitor 列表与详情——完全复用 Home.vue 已验证的请求范式 getMonitorList('active') + getMonitorDetail(hotelId)；van-tabs 两 Tab；概览 Tab 渲染 HotelHeaderCard + 本店指标卡 + 竞争圈速览（复用 CompetitorStrip，点击跳 /circle）；历史 Tab 渲染 HistoryTrend + 采集明细列表；多店切换复用 P4 底部弹层选择器范式，含 requestedHotelId + 请求序号双重竞态防护——照搬 Home.vue 的 detailRequestSeq 模式）

关键结构：

```vue
<script setup lang="ts">
// 数据获取：与 Home.vue 相同的接口与竞态防护范式
import { getMonitorList, getMonitorDetail } from '../services/monitor'
// detailRequestSeq 竞态防护 —— 照搬 Home.vue 现有实现
let detailRequestSeq = 0
async function loadCurrentDetail(hotelId: string) {
  const requestSeq = ++detailRequestSeq
  const detail = await getMonitorDetail(hotelId, 'today')
  if (requestSeq !== detailRequestSeq || currentHotelId.value !== hotelId) return
  currentDetail.value = detail
}
</script>
<template>
  <div class="hotel-workspace">
    <HotelHeaderCard ... @switch="showPicker = true" />
    <van-tabs v-model:active="activeTab">
      <van-tab title="概览"><!-- 本店指标 + CompetitorStrip(点击→/circle) --></van-tab>
      <van-tab title="历史"><!-- HistoryTrend + 明细列表 --></van-tab>
    </van-tabs>
    <!-- 多店选择弹层：复用 P4 van-popup 底部弹层（酒店名+集团城市+勾选） -->
  </div>
</template>
```

- [ ] **Step 4: CompetitorHub.vue**（竞争圈壳：调 getMonitorDetail(hotelId,'today') 取 nearby 竞对列表渲染简单卡片（价差占位）；无竞对时空态引导；"管理竞对"按钮跳 /circle/manage）

```vue
<script setup lang="ts">
// 竞争圈壳：nearby 来自 monitor/detail（M2 换 compare 接口）
import { getMonitorList, getMonitorDetail } from '../services/monitor'
const competitors = ref<Array<{ hotelName: string; minPrice: number | null }>>([])
// 加载逻辑与 HotelWorkspace 相同范式；空态判断 competitors.length === 0
</script>
<template>
  <div class="competitor-hub">
    <div class="hub-head">
      <div class="title">竞争圈</div>
      <van-button size="small" plain round to="/circle/manage">管理竞对</van-button>
    </div>
    <!-- 空态引导 -->
    <div v-if="!loading && competitors.length === 0" class="empty-guide">
      <div class="empty-icon">⚔️</div>
      <div class="empty-title">还没有竞对参照</div>
      <div class="empty-desc">添加 2-3 家周边竞对酒店，解锁价格对比、动态追踪与调价预警</div>
      <van-button type="primary" round to="/circle/manage">+ 添加竞对</van-button>
      <div class="empty-foot">免费版可添加 3 家竞对</div>
    </div>
    <!-- 有竞对：简单列表占位（M2 升级为对比矩阵） -->
    <div v-else class="comp-list">
      <div v-for="c in competitors" :key="c.hotelName" class="comp-item">
        <span class="name">{{ c.hotelName }}</span>
        <span class="price">{{ c.minPrice != null ? '¥' + c.minPrice : '暂无' }}</span>
      </div>
    </div>
  </div>
</template>
```

- [ ] **Step 5: DecisionHub.vue**（决策中心壳：van-tabs 两 Tab；Tab1 预警 = 完整迁移 Alerts.vue 列表主体（getAlerts 调用、卡片渲染、已读处理全部照搬）；Tab2 AI 建议 = 完整迁移 Analytics.vue 的建议列表主体（getAiAdviceOverview 调用照搬）；预警设置入口按钮跳既有设置路由）

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { getAlerts } from '../services/alerts'
import { getAiAdviceOverview } from '../services/aiAdvice'
// Tab1/Tab2 懒加载各自数据；未读数用 getAlertSummary 显示在 Tab 标题角标
</script>
<template>
  <div class="decision-hub">
    <van-tabs v-model:active="activeTab">
      <van-tab :title="`预警${unreadCount ? ' ' + unreadCount : ''}`">
        <!-- Alerts.vue 列表主体迁移 -->
      </van-tab>
      <van-tab title="AI 建议">
        <!-- Analytics.vue 建议列表主体迁移 -->
      </van-tab>
    </van-tabs>
  </div>
</template>
```

- [ ] **Step 6: 运行 v2Navigation 测试**（仍未过——路由未接，Task 3 接上后过）

Run: `cd frontend-h5 && node --test tests/v2Navigation.test.mjs`
Expected: 路由断言仍 FAIL（组件已建但未注册路由）

- [ ] **Step 7: 提交**

```bash
git add frontend-h5/src/pages/HotelWorkspace.vue frontend-h5/src/pages/CompetitorHub.vue frontend-h5/src/pages/DecisionHub.vue frontend-h5/src/components/HotelHeaderCard.vue frontend-h5/src/components/HistoryTrend.vue
git commit -m "feat: add hotel workspace, competitor hub and decision hub shells"
```

---

### Task 3: 路由重构 + App.vue 导航切换（GREEN）

**Files:**
- Modify: `frontend-h5/src/router/index.ts`
- Modify: `frontend-h5/src/App.vue`

- [ ] **Step 1: router/index.ts 修改**

路由表变更（保留 admin/登录/订单/设置/搜索/报告等不动）：

```ts
// 新增（懒加载）
{ path: '/hotel', name: 'HotelWorkspace', component: () => import('../pages/HotelWorkspace.vue') },
{ path: '/hotel/:id', redirect: (to) => ({ path: '/hotel', query: { h: to.params.id as string } }) },
{ path: '/circle', name: 'CompetitorHub', component: () => import('../pages/CompetitorHub.vue') },
{ path: '/circle/manage', name: 'CompetitorManage', component: Competitors },
{ path: '/circle/competitor/:competitorHotelId', name: 'CompetitorDetail', component: () => import('../pages/CompetitorDetail.vue') },  // M2 落地，本里程碑注册占位路由指向 CompetitorHub
{ path: '/decision', name: 'DecisionHub', component: () => import('../pages/DecisionHub.vue') },

// 旧路由改重定向（原 component 行删除）
{ path: '/monitors', redirect: '/hotel' },
{ path: '/alerts', redirect: '/decision' },
{ path: '/analytics', redirect: '/decision' },
{ path: '/analytics/:hotelId', redirect: '/decision' },
{ path: '/competitors', redirect: '/circle' },
```

注意：本里程碑 `/circle/competitor/:competitorHotelId` 暂指向 CompetitorHub（占位），M2 创建 CompetitorDetail.vue 后切换。

- [ ] **Step 2: App.vue 底部导航替换**

```vue
<van-tabbar v-if="showTabbar" v-model="active" route class="app-tabbar">
  <van-tabbar-item to="/">首页</van-tabbar-item>
  <van-tabbar-item to="/hotel">我的酒店</van-tabbar-item>
  <van-tabbar-item to="/circle">竞争圈</van-tabbar-item>
  <van-tabbar-item to="/decision">决策中心</van-tabbar-item>
  <van-tabbar-item to="/profile">我的</van-tabbar-item>
</van-tabbar>
```

- [ ] **Step 3: 运行 v2Navigation 测试确认 GREEN**

Run: `cd frontend-h5 && node --test tests/v2Navigation.test.mjs`
Expected: PASS

- [ ] **Step 4: 提交**

```bash
git add frontend-h5/src/router/index.ts frontend-h5/src/App.vue
git commit -m "feat: switch to v2 navigation with circle and decision routes"
```

---

### Task 4: Home.vue 入口指向 + 既有测试修复

**Files:**
- Modify: `frontend-h5/src/pages/Home.vue`（"进竞争圈"more 链接 to="/circle"；酒店卡片点击从 /hotel/:id 改 /hotel）
- Modify: `frontend-h5/tests/homeCockpit.test.mjs`（断言随路由更新）
- Modify: `frontend-h5/tests/hotelCopy.test.mjs`（如断言涉及旧路由文案）
- Modify: `frontend-h5/tests/adminFeatureMap` 相关测试如受影响（admin 路由不动，预计无影响，跑全量确认）

- [ ] **Step 1: Home.vue 修改**：竞争圈速览 more 由跳分析改为 `to="/circle"`；驾驶舱酒店卡跳 `/hotel`
- [ ] **Step 2: 更新受影响测试断言**（保持测试语义不变，仅改路由字符串）
- [ ] **Step 3: 运行 H5 全量测试**

Run: `cd frontend-h5 && npm test`
Expected: 全部 PASS（33+2 项）

- [ ] **Step 4: 提交**

```bash
git add frontend-h5/src/pages/Home.vue frontend-h5/tests/
git commit -m "fix: point home entries to v2 hub routes"
```

---

### Task 5: 删除旧页面 + 收尾验证

**Files:**
- Delete: `frontend-h5/src/pages/MonitorList.vue`、`HotelDetail.vue`、`Analytics.vue`、`AnalyticsDetail.vue`、`Alerts.vue`

- [ ] **Step 1: 确认无引用残留**

Run: `cd frontend-h5 && grep -rn "MonitorList\|HotelDetail\|AnalyticsDetail" src/ --include=*.vue --include=*.ts | grep -v "pages/"`
Expected: 无输出（路由与导入已全部指向新页面；Alerts 组件名可能被 DecisionHub 内部沿用则不删文件仅删路由——以 grep 实际结果为准，若 DecisionHub 直接内联了列表主体则可删）

- [ ] **Step 2: 删除文件**（Alerts.vue 若其"预警设置"子功能有独立路由入口则保留该部分文件，仅移除列表页路由——按 Step 1 实际引用关系执行）

```bash
git rm frontend-h5/src/pages/MonitorList.vue frontend-h5/src/pages/HotelDetail.vue frontend-h5/src/pages/Analytics.vue frontend-h5/src/pages/AnalyticsDetail.vue
```

- [ ] **Step 3: 全量验证**

Run: `cd frontend-h5 && npm test && npx vite build`
Expected: 测试全 PASS；build 成功无 TS 报错

Run: `cd backend && npm test`（确认未受影响）
Expected: 145 PASS

- [ ] **Step 4: LSP 诊断**

对 `frontend-h5/src/pages/` 与 `frontend-h5/src/router/index.ts` 运行 error 级诊断
Expected: 无 error

- [ ] **Step 5: 提交**

```bash
git add -A frontend-h5
git commit -m "chore: remove legacy monitor, hotel detail, analytics and alerts pages"
```

---

### Task 6: 运行时 E2E 验收

- [ ] **Step 1: 重启 H5（backend 不动）**

Run: `/home/bttme/.local/node_modules/pm2/bin/pm2 restart hotelradar-h5 && /home/bttme/.local/node_modules/pm2/bin/pm2 restart hotelradar-backend`
确认新 PID + online + `/health` 200 + H5 200

- [ ] **Step 2: playwright-core 真实页面验收**（复用既有 E2E 范式：注册临时账号 → POST /api/hotels/monitor 认领带 lat/lng/city/cityCode 自动填竞争圈 → headless chromium）

验收点：
1. 底部导航五项：首页/我的酒店/竞争圈/决策中心/我的
2. 我的酒店页：单店直达两 Tab；概览含酒店卡+竞对速览；历史含走势图
3. 竞争圈页：有竞对时显示列表；删除竞对后空态引导出现
4. 决策中心：默认预警 Tab；切 AI 建议 Tab 可见建议列表（或空态）
5. 旧路由 `/monitors`、`/alerts`、`/analytics`、`/competitors` 均 302 到新路由
6. 多店切换（pro 账号或临时改套餐）：选择器正常、切换后数据正确

- [ ] **Step 3: mongosh 精确清理临时账号**

Run: `docker exec hotelradar-mongo-min mongosh --quiet --port 27018 hotelradar` 按 userId 删除 users/monitorlists/alertrules/creditaccounts，残留检查返回 `{}`

- [ ] **Step 4: 同步 backend/public**（保持一体化入口新鲜——沿用已确认方案 1）

```bash
rm -rf backend/public && cp -r frontend-h5/dist backend/public
git add backend/public && git commit -m "chore: sync backend public assets with v2 M1 build"
```

- [ ] **Step 5: 工作区检查**

Run: `git status --short`
Expected: 干净（city-codes 运行时变更如出现则单独 stash，不提交）

---

## M2-M6 后续计划

M1 验收通过后，按同一模式逐里程碑出计划：M2 竞争圈对比分析（compareService + CompetitorHub 完整化 + CompetitorDetail）、M3 对比预警、M4 预测+AI 信号、M5 Admin 重构、M6 语义清扫。每份计划独立提交至 `docs/superpowers/plans/`。
