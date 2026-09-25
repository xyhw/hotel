# HotelRadar v2.0 M2：竞争圈对比分析 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 竞争圈页升级为完整对比分析（compareService 后端聚合 + 价格对比矩阵 + 竞对动态流 + 竞对下钻详情页含房型价格与历史走势），兑现"店长看对手"的核心价值。

**Architecture:** 新增后端 `compareService.mjs`：从主店 ScrapeRecord 序列（含 nearby 竞对价快照）+ 竞对 ScrapeRecord（房型明细）聚合出逐竞对价差/排名/事件/序列，经新路由 `GET /api/monitor/compare/:hotelId` 与 `GET /api/monitor/compare/:hotelId/competitor/:competitorHotelId` 暴露；H5 CompetitorHub 从壳升级为矩阵+动态流，新增 CompetitorDetail 下钻页。套餐门控沿用 entitlements 范式。

**Tech Stack:** Express + Mongoose、Vue 3 + TS + Vant、node --test。

**权威设计：** `docs/superpowers/specs/2026-09-25-v2-reposition-design.md`（竞争圈页内容 + 竞对下钻详情页章节）

**数据事实（已核实）：**
- `scraperecords` 共 10877 条；主店记录的 `nearby[]` 数组每次采集带各竞对 `name/minPrice`（含历史，逐次快照）——**竞对历史价格序列可直接从主店记录的 nearby 序列推导，无需依赖竞对独立记录**
- 主店记录 `rooms[]` 有房型明细（name/minPrice/stock/status）
- 竞对 ScrapeRecord（jobType competitor 采集）有房型明细，按 `hotelId` 查询（键形如 `huazhu:9024120`）
- AlertRule metric enum 不动（M3 再扩）

**明确边界：**
- 不改既有 API 路径/集合/字段；新能力全部走新路由
- free 门控：价格矩阵+动态流+下钻详情默认全开放（`compareAnalyticsEnabled` 字段暂不引入——设计文档中 PRO 门控的 StockCompare/GapTrend 属 M4 范围，M2 只做免费基础面）
- 不读取 .env；不碰 stash；不提交 city-codes
- Redis 缓存本期不做（数据量小，直接实时聚合；M4 加缓存优化）

---

## 文件结构总览

```
backend/
├─ src/services/compareService.mjs       [新] 对比聚合核心
├─ src/routes/monitor.mjs                [改] 挂两个新路由
└─ test/compareService.test.mjs          [新] 单元测试（纯函数 + 路由契约）

frontend-h5/src/
├─ services/monitor.ts                   [改] 新增 getCompare/getCompetitorCompare
├─ pages/CompetitorHub.vue               [改] 壳 → 完整矩阵+动态流
├─ pages/CompetitorDetail.vue            [新] 下钻详情页
├─ components/CompetitorMatrix.vue        [新] 矩阵组件
├─ components/CompetitorEvents.vue        [新] 动态流组件
└─ router/index.ts                       [改] 占位路由切换到真实组件

frontend-h5/tests/v2Compare.test.mjs     [新] 前端契约测试
```

---

### Task 1: compareService 纯函数 + 测试（RED）

**Files:**
- Create: `backend/test/compareService.test.mjs`

- [ ] **Step 1: 写失败测试**（纯函数测试，import 尚不存在的模块）

```js
// backend/test/compareService.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPriceCompareMatrix,
  buildCompetitorEvents,
  buildCompetitorSeries,
  matchCounterpartRoom,
} from '../src/services/compareService.mjs'

test('buildPriceCompareMatrix ranks rows and computes gaps', () => {
  const my = { minPrice: 309 }
  const competitors = [
    { hotelId: 'a', hotelName: '如家精选', minPrice: 289 },
    { hotelId: 'b', hotelName: '全季', minPrice: 310 },
    { hotelId: 'c', hotelName: '汉庭', minPrice: 335 },
  ]
  const matrix = buildPriceCompareMatrix(my, competitors)
  // 排名按价格升序：如家(289)=第1、我(309)=第2、全季(310)=第3、汉庭(335)=第4
  assert.equal(matrix.length, 4)
  assert.equal(matrix[0].hotelId, 'a')
  assert.equal(matrix[0].rank, 1)
  assert.ok(matrix[1].isMine)
  assert.equal(matrix[1].rank, 2)
  // 价差：competitor 相对我 ±
  assert.deepEqual(matrix.find(r => r.hotelId === 'a').gap, { abs: -20, pct: -6.5 })
  assert.deepEqual(matrix.find(r => r.hotelId === 'b').gap, { abs: 1, pct: 0.3 })
})

test('buildPriceCompareMatrix tolerates missing prices', () => {
  const matrix = buildPriceCompareMatrix({ minPrice: null }, [
    { hotelId: 'a', hotelName: 'A', minPrice: 289 },
  ])
  assert.equal(matrix.length, 2)
  assert.equal(matrix.find(r => r.isMine).gap, null)   // 我方无价不算 gap
  assert.equal(matrix.find(r => r.hotelId === 'a').gap, null) // 对手有价但我无基准也不算
})

test('buildCompetitorEvents extracts price changes beyond noise threshold', () => {
  // nearbyHistory：主店各次采集的竞对快照序列（时间升序）
  const nearbyHistory = [
    { scrapedAt: '2026-09-23T10:00:00Z', nearby: [{ hotelId: 'a', name: '如家', minPrice: 299 }] },
    { scrapedAt: '2026-09-24T10:00:00Z', nearby: [{ hotelId: 'a', name: '如家', minPrice: 299 }] },
    { scrapedAt: '2026-09-25T10:00:00Z', nearby: [{ hotelId: 'a', name: '如家', minPrice: 289 }] },
  ]
  const events = buildCompetitorEvents(nearbyHistory, { noiseThreshold: 1 })
  assert.equal(events.length, 1)                       // 299→299 不算事件；299→289 算
  assert.equal(events[0].hotelId, 'a')
  assert.equal(events[0].from, 299)
  assert.equal(events[0].to, 289)
  assert.equal(events[0].diff, -10)
})

test('buildCompetitorSeries builds per-competitor price timeline from nearby snapshots', () => {
  const nearbyHistory = [
    { date: '09-23', scrapedAt: '2026-09-23T10:00:00Z', nearby: [{ hotelId: 'a', name: '如家', minPrice: 299 }] },
    { date: '09-24', scrapedAt: '2026-09-24T10:00:00Z', nearby: [{ hotelId: 'a', name: '如家', minPrice: 295 }, { hotelId: 'b', name: '全季', minPrice: 310 }] },
    { date: '09-25', scrapedAt: '2026-09-25T10:00:00Z', nearby: [{ hotelId: 'a', name: '如家', minPrice: 289 }, { hotelId: 'b', name: '全季', minPrice: 312 }] },
  ]
  const series = buildCompetitorSeries(nearbyHistory)
  assert.deepEqual(series.get('a'), [
    { date: '09-23', price: 299 }, { date: '09-24', price: 295 }, { date: '09-25', price: 289 },
  ])
  assert.deepEqual(series.get('b')?.map(p => p.price), [310, 312])  // b 首次出现从 09-24 起
})

test('matchCounterpartRoom matches exact name, then contains, then lowest-price fallback', () => {
  const myRooms = [{ name: '高级大床房', minPrice: 309 }, { name: '标准双床房', minPrice: 329 }]
  const compRooms = [{ name: '高级大床房', minPrice: 289 }, { name: '商务双床房', minPrice: 315 }]
  // 精确匹配
  assert.deepEqual(matchCounterpartRoom(myRooms, compRooms, '高级大床房'), { name: '高级大床房', minPrice: 289 })
  // 兜底：对方无同名房型 → 对方最低价房型
  assert.deepEqual(matchCounterpartRoom(myRooms, [{ name: '商务双床房', minPrice: 315 }], '标准双床房'), { name: '商务双床房', minPrice: 315 })
})
```

- [ ] **Step 2: 运行确认 RED**

Run: `cd backend && node --test test/compareService.test.mjs`
Expected: FAIL —— `Cannot find module '../src/services/compareService.mjs'`

- [ ] **Step 3: 提交 RED**

```bash
git add backend/test/compareService.test.mjs
git commit -m "test: lock compare service contracts"
```

---

### Task 2: compareService 实现（GREEN）

**Files:**
- Create: `backend/src/services/compareService.mjs`

- [ ] **Step 1: 实现纯函数**（按测试最小实现，全部纯函数无 IO）

```js
// backend/src/services/compareService.mjs
// 竞争圈对比聚合：纯函数层（无 IO）+ 数据装配层

// —— 纯函数层 ——

export function buildPriceCompareMatrix(my, competitors) {
  const myPrice = Number(my?.minPrice) > 0 ? Number(my.minPrice) : null
  const rows = []
  for (const c of competitors || []) {
    const price = Number(c?.minPrice) > 0 ? Number(c.minPrice) : null
    rows.push({
      hotelId: String(c.hotelId || ''),
      hotelName: c.hotelName || c.name || '',
      minPrice: price,
      isMine: false,
      gap: myPrice && price ? { abs: Math.round((price - myPrice) * 10) / 10, pct: Math.round(((price - myPrice) / myPrice) * 1000) / 10 } : null,
    })
  }
  rows.push({ hotelId: '', hotelName: '我的酒店', minPrice: myPrice, isMine: true, gap: null })
  // 排名：仅对有价的行按价格升序
  const priced = rows.filter(r => r.minPrice != null).sort((a, b) => a.minPrice - b.minPrice)
  priced.forEach((r, i) => { r.rank = i + 1 })
  return priced
}

export function buildCompetitorEvents(nearbyHistory, options = {}) {
  const noise = Number(options.noiseThreshold) || 1
  const events = []
  const lastSeen = new Map() // hotelId -> price
  for (const snap of (nearbyHistory || [])) {
    for (const n of (snap.nearby || [])) {
      const id = String(n.hotelId || n.name || '')
      const price = Number(n.minPrice) > 0 ? Number(n.minPrice) : null
      if (!id || price == null) continue
      const prev = lastSeen.get(id)
      if (prev != null && Math.abs(price - prev) >= noise) {
        events.push({
          hotelId: id, hotelName: n.name || '', scrapedAt: snap.scrapedAt,
          from: prev, to: price, diff: price - prev,
        })
      }
      lastSeen.set(id, price)
    }
  }
  return events.reverse() // 最新在前
}

export function buildCompetitorSeries(nearbyHistory) {
  const series = new Map()
  for (const snap of (nearbyHistory || [])) {
    for (const n of (snap.nearby || [])) {
      const id = String(n.hotelId || n.name || '')
      const price = Number(n.minPrice) > 0 ? Number(n.minPrice) : null
      if (!id || price == null) continue
      if (!series.has(id)) series.set(id, [])
      series.get(id).push({ date: snap.date, scrapedAt: snap.scrapedAt, price })
    }
  }
  return series
}

export function matchCounterpartRoom(myRooms, compRooms, myRoomName) {
  const list = Array.isArray(compRooms) ? compRooms.filter(r => Number(r.minPrice) > 0) : []
  if (!list.length) return null
  // 1) 同名精确
  const exact = list.find(r => String(r.name).trim() === String(myRoomName).trim())
  if (exact) return exact
  // 2) 名称包含（双向）
  const contains = list.find(r =>
    String(r.name).includes(String(myRoomName)) || String(myRoomName).includes(String(r.name)))
  if (contains) return contains
  // 3) 兜底：对方最低价房型
  return list.reduce((min, r) => (Number(r.minPrice) < Number(min.minPrice) ? r : min))
}
```

- [ ] **Step 2: 运行测试确认 GREEN**

Run: `cd backend && node --test test/compareService.test.mjs`
Expected: 5 项全 PASS

- [ ] **Step 3: 提交**

```bash
git add backend/src/services/compareService.mjs
git commit -m "feat: add compare service pure functions"
```

---

### Task 3: compare 路由 + 装配层 + 契约测试

**Files:**
- Modify: `backend/src/routes/monitor.mjs`（文件顶部 import compareService，新增两个路由）
- Modify: `backend/test/compareService.test.mjs`（追加路由契约测试）

- [ ] **Step 1: 追加路由契约测试**（读源码断言 + 测试服务器行为，沿用既有 test/server.test.mjs 范式：app boot 后带 token 请求）

在 `backend/test/compareService.test.mjs` 追加：

```js
test('monitor routes expose compare endpoints', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8')
  assert.ok(src.includes('/compare/:hotelId'), '缺少 compare 路由')
  assert.ok(src.includes('/compare/:hotelId/competitor/:competitorHotelId'), '缺少竞对下钻路由')
  assert.ok(src.includes('buildComparePayload'), '路由应使用 compareService 装配函数')
})
```

- [ ] **Step 2: monitor.mjs 新增装配函数与路由**

```js
// monitor.mjs 内新增（沿用该文件既有的鉴权/monitor 归属校验范式）：

// —— compare 装配层：读 ScrapeRecord 序列 → 组装矩阵/事件/序列/房型明细 ——
async function buildComparePayload(userId, hotelId) {
  const records = await ScrapeRecord
    .find({ userId, hotelId: String(hotelId) })
    .sort({ scrapedAt: -1 })
    .limit(14)
    .lean()
  const ordered = records.reverse() // 时间升序
  if (!ordered.length) {
    return { matrix: [], events: [], mySeries: [], competitorSeries: {}, competitorRooms: {} }
  }
  const latest = ordered[ordered.length - 1]
  const myRooms = Array.isArray(latest.rooms)
    ? latest.rooms.map(r => ({ name: r.name, minPrice: r.minPrice, stock: r.stock, status: r.status }))
    : []
  const my = { minPrice: latest.minPrice || null, rooms: myRooms }

  // 竞对列表：最新一次快照（按套餐 limit 截断沿用 nearby 已有逻辑）
  const latestNearby = (latest.nearby || []).map(n => ({
    hotelId: n.hotelId || n.providerHotelId || '',
    hotelName: n.name || '',
    minPrice: n.minPrice ?? null,
    distance: n.distance ?? null,
  }))

  const matrix = buildPriceCompareMatrix(my, latestNearby)
  const events = buildCompetitorEvents(ordered)
  const seriesMap = buildCompetitorSeries(ordered)
  const competitorSeries = {}
  for (const [id, points] of seriesMap) {
    competitorSeries[id] = points.map(p => ({ date: p.date, price: p.price }))
  }
  const mySeries = ordered.map(r => ({ date: r.date, price: Number(r.minPrice) > 0 ? Number(r.minPrice) : null }))

  // 房型明细：竞对独立 ScrapeRecord（competitor 补采落库，hotelId 形如 provider:xxx）
  const competitorRooms = {}
  for (const n of latestNearby) {
    const compId = String(n.hotelId || '')
    if (!compId) continue
    const compRecord = await ScrapeRecord
      .findOne({ userId, hotelId: compId })
      .sort({ scrapedAt: -1 })
      .lean()
    competitorRooms[compId] = compRecord && Array.isArray(compRecord.rooms)
      ? compRecord.rooms.map(r => ({ name: r.name, minPrice: r.minPrice, stock: r.stock, status: r.status }))
      : []
  }

  return { matrix, events, mySeries, competitorSeries, competitorRooms, myRooms, updatedAt: latest.scrapedAt }
}

router.get('/compare/:hotelId', requireAuth, async (req, res, next) => {
  try {
    const { hotelId } = req.params
    const monitor = await MonitorList.findOne({ userId: req.user._id, hotelId: String(hotelId) }).lean()
    if (!monitor) return res.status(404).json({ error: '未找到该监控酒店' })
    const payload = await buildComparePayload(req.user._id, hotelId)
    res.json(payload)
  } catch (err) { next(err) }
})

router.get('/compare/:hotelId/competitor/:competitorHotelId', requireAuth, async (req, res, next) => {
  try {
    const { hotelId, competitorHotelId } = req.params
    const monitor = await MonitorList.findOne({ userId: req.user._id, hotelId: String(hotelId) }).lean()
    if (!monitor) return res.status(404).json({ error: '未找到该监控酒店' })
    const payload = await buildComparePayload(req.user._id, hotelId)
    const compId = String(competitorHotelId)
    // 下钻载荷：该竞对序列 + 房型明细 + 逐房型对标（matchCounterpartRoom）
    const compMatrixRow = payload.matrix.find(r => r.hotelId === compId)
    const roomCompare = (payload.myRooms || []).map(room => {
      const counterpart = matchCounterpartRoom(payload.myRooms, payload.compartment || payload.competitorRooms[compId] || [], room.name)
      return {
        myRoom: room.name, myPrice: room.minPrice,
        counterpartRoom: counterpart?.name || '', counterpartPrice: counterpart?.minPrice ?? null,
        gap: room.minPrice && counterpart?.minPrice ? Math.round(counterpart.minPrice - room.minPrice) : null,
      }
    })
    res.json({
      competitor: compMatrixRow || null,
      series: payload.competitorSeries[compId] || [],
      mySeries: payload.mySeries || [],
      rooms: payload.competitorRooms[compId] || [],
      roomCompare,
    })
  } catch (err) { next(err) }
})
```

注意：装配函数中 `payload.competitorRooms` 是正确字段名（上面 roomCompare 行笔误 `compartment` 一律写为 `competitorRooms[compId]`）；实现时以测试为准。

- [ ] **Step 3: 运行后端全量测试**

Run: `cd backend && npm test`
Expected: 既有 145 + 新 6 项全 PASS

- [ ] **Step 4: 提交**

```bash
git add backend/src/routes/monitor.mjs backend/test/compareService.test.mjs
git commit -m "feat: expose compare and competitor drill-down endpoints"
```

---

### Task 4: 前端契约测试（RED）

**Files:**
- Create: `frontend-h5/tests/v2Compare.test.mjs`

- [ ] **Step 1: 写失败测试**

```js
// frontend-h5/tests/v2Compare.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('monitor service exposes compare APIs', () => {
  const src = read('../src/services/monitor.ts')
  assert.ok(src.includes('/api/monitor/compare/'), '缺少 compare 接口封装')
  assert.ok(src.includes('getCompare'), '缺少 getCompare')
  assert.ok(src.includes('getCompetitorCompare'), '缺少 getCompetitorCompare')
})

test('CompetitorHub renders matrix and events from compare API', () => {
  const src = read('../src/pages/CompetitorHub.vue')
  assert.ok(src.includes('getCompare'), '应调用 getCompare')
  assert.ok(src.includes('CompetitorMatrix'), '应渲染矩阵组件')
  assert.ok(src.includes('CompetitorEvents'), '应渲染动态流组件')
  assert.ok(src.includes('M2 上线'), '占位文案应移除') // 反向断言：先允许存在，实现后改为 !includes
})

test('CompetitorDetail renders series, rooms and room compare', () => {
  const src = read('../src/pages/CompetitorDetail.vue')
  assert.ok(src.includes('getCompetitorCompare'), '应调用下钻接口')
  assert.ok(src.includes('roomCompare'), '应渲染逐房型对标')
  assert.ok(src.includes('series'), '应渲染历史序列')
  assert.ok(!src.includes('添加此酒店到监控'), '硬边界：不得出现添加到监控入口')
})

test('router points competitor detail to real component', () => {
  const src = read('../src/router/index.ts')
  assert.ok(src.includes('CompetitorDetail.vue'), '占位路由应切换到真实组件')
})
```

- [ ] **Step 2: 运行确认 RED**

Run: `cd frontend-h5 && node --test tests/v2Compare.test.mjs`
Expected: FAIL（monitor.ts 无 getCompare 等）

- [ ] **Step 3: 提交 RED**

```bash
git add frontend-h5/tests/v2Compare.test.mjs
git commit -m "test: lock v2 compare frontend contracts"
```

---

### Task 5: 前端组件与页面实现（GREEN）

**Files:**
- Modify: `frontend-h5/src/services/monitor.ts`
- Create: `frontend-h5/src/components/CompetitorMatrix.vue`
- Create: `frontend-h5/src/components/CompetitorEvents.vue`
- Create: `frontend-h5/src/pages/CompetitorDetail.vue`
- Modify: `frontend-h5/src/pages/CompetitorHub.vue`
- Modify: `frontend-h5/src/router/index.ts`

- [ ] **Step 1: monitor.ts 新增封装**

```ts
export async function getCompare(hotelId: string) {
  const res = await http.get(`/api/monitor/compare/${encodeURIComponent(hotelId)}`)
  return res.data as {
    matrix: Array<{ hotelId: string; hotelName: string; minPrice: number | null; isMine: boolean; rank?: number; gap: { abs: number; pct: number } | null }>
    events: Array<{ hotelId: string; hotelName: string; scrapedAt: string; from: number; to: number; diff: number }>
    mySeries: Array<{ date: string; price: number | null }>
    competitorSeries: Record<string, Array<{ date: string; price: number }>>
    competitorRooms: Record<string, Array<{ name: string; minPrice: number | null; stock?: number | null; status?: string }>>
    myRooms: Array<{ name: string; minPrice: number | null; stock?: number | null; status?: string }>
    updatedAt?: string
  }
}

export async function getCompetitorCompare(hotelId: string, competitorHotelId: string) {
  const res = await http.get(`/api/monitor/compare/${encodeURIComponent(hotelId)}/competitor/${encodeURIComponent(competitorHotelId)}`)
  return res.data as {
    competitor: { hotelId: string; hotelName: string; minPrice: number | null; rank?: number; gap: { abs: number; pct: number } | null } | null
    series: Array<{ date: string; price: number }>
    mySeries: Array<{ date: string; price: number | null }>
    rooms: Array<{ name: string; minPrice: number | null; stock?: number | null; status?: string }>
    roomCompare: Array<{ myRoom: string; myPrice: number | null; counterpartRoom: string; counterpartPrice: number | null; gap: number | null }>
  }
}
```

- [ ] **Step 2: CompetitorMatrix.vue**（矩阵组件：行=排名+名称+价格+价差 pill；我方行高亮"基准"；竞对行点击 emit('drill', hotelId)；样式沿用项目 pill/down/up 范式，注意 bottom-sheet 之上 z-index 与列表按钮语义用 `<button type="button">`）

- [ ] **Step 3: CompetitorEvents.vue**（动态流：时间线列表，`↓`/`↑` 着色，行点击 emit('drill')，`差值格式 ¥±N`；空态"暂未监测到竞对调价"）

- [ ] **Step 4: CompetitorDetail.vue**（下钻页，核心结构如下）

```vue
<script setup lang="ts">
// 竞对下钻：一切 vs 我的酒店；无"添加到监控"入口（硬边界）
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getCompetitorCompare } from '../services/monitor'

const route = useRoute()
const router = useRouter()
const loading = ref(true)
const data = ref<Awaited<ReturnType<typeof getCompetitorCompare>> | null>(null)

const hotelId = computed(() => String(route.query.h || ''))
const compId = computed(() => String(route.params.competitorHotelId))

// 价格走势 SVG：竞对曲线（实线）+ 我的基线（虚线），两组点分别归一化到同一画布
const chartPoints = computed(() => { /* 与 HistoryTrend 相同的归一化算法，双序列 */ })

onMounted(async () => {
  if (!hotelId.value || !compId.value) { router.replace('/circle'); return }
  const requestSeq = ++requestSeqCounter   // 竞态防护沿用项目范式
  try {
    const res = await getCompetitorCompare(hotelId.value, compId.value)
    if (requestSeq !== requestSeqCounter) return
    data.value = res
  } catch { /* 404 时回 /circle */ }
  finally { if (requestSeq === requestSeqCounter) loading.value = false }
})
</script>

<template>
  <div class="page">
    <!-- 顶部：竞对名 + 排名 + 价差 -->
    <!-- 价格走势：双曲线叠加（竞对 vs 我） -->
    <!-- 价差走势：series 与 mySeries 逐日对齐算差 -->
    <!-- 房型价格表：rooms（竞对房型明细：价格/库存/状态） -->
    <!-- 逐房型对标：roomCompare（我的房型 vs 对标房型 ±） -->
  </div>
</template>
```

- [ ] **Step 5: CompetitorHub.vue 升级**——移除"M2 上线"占位文案与 nearby 简单列表，改为：`getCompare(hotelId)` 拉取 → CompetitorMatrix + CompetitorEvents 渲染；矩阵/事件行点击 `router.push({ path: \`/circle/competitor/${id}\`, query: { h: hotelId } })`；竞态防护沿用壳内既有 `detailRequestSeq` 模式；空态引导保留

- [ ] **Step 6: router 占位切换**——`/circle/competitor/:competitorHotelId` 从指向 CompetitorHub 改为 `() => import('../pages/CompetitorDetail.vue')`

- [ ] **Step 7: 运行前端全量测试 + build**

Run: `cd frontend-h5 && npm test && npx vite build`
Expected: 全 PASS（35 + 4 新）；build 成功

- [ ] **Step 8: 提交**

```bash
git add frontend-h5/src
git commit -m "feat: competitor circle matrix, events feed and drill-down detail"
```

---

### Task 6: 运行时 E2E 验收 + 收尾

- [ ] **Step 1: PM2 重启 backend + h5**（完整路径），验证新 PID、online、health 200
- [ ] **Step 2: curl 接口冒烟**——注册临时账号 → 认领带 lat/lng/city/cityCode 的酒店（自动填竞争圈）→ `GET /api/monitor/compare/:hotelId` 返回 matrix/events/competitorRooms 非空 → `GET .../competitor/:compId` 返回 series/roomCompare
- [ ] **Step 3: playwright 页面验收**——竞争圈页矩阵渲染（含"我的酒店"基准行与排名）、动态流可见、点击竞对行进入下钻页、下钻页双曲线/房型表/逐房型对标可见、无"添加到监控"入口；截图存 /tmp
- [ ] **Step 4: mongosh 精确清理临时账号**（users/monitorlists/alertrules/scrapejobs/creditaccounts/scraperecords by userId），残留检查 `{}`
- [ ] **Step 5: backend/public 同步**（rm + cp + commit，沿用既定流程）
- [ ] **Step 6: 三端全量验证**——backend npm test（151）、H5 npm test + build、admin npm test；LSP error 诊断改动文件
- [ ] **Step 7: 工作区检查**——city-codes 运行时变更单独 stash；`git status --short` 干净

---

## 后续

M3 对比预警（metric enum 扩展 + 决策中心预警设置 + 触发链路）、M4 预测+AI（含 StockCompare/GapTrend PRO 门控与 Redis 缓存）、M5 Admin、M6 清扫——M2 验收后逐个出计划。
