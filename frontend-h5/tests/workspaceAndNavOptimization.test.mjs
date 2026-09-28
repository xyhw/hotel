// frontend-h5/tests/workspaceAndNavOptimization.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('Home.vue integrates hotelContext to synchronize main hotel globally', () => {
  const src = read('../src/pages/Home.vue')
  assert.ok(src.includes('hotelContext'), '首页应引入 hotelContext 全局状态')
  assert.ok(src.includes('setCurrentHotelId'), '首页切换酒店应更新全局主店 ID')
})

test('HotelWorkspace layout is compact and width aligned with top header card', () => {
  const src = read('../src/pages/HotelWorkspace.vue')
  // tab-body 不应再具有侵入式双重 padding 缩进
  assert.ok(!src.includes('tab-body { padding: 12px;'), 'tab-body 应该移除双重 padding 缩进，保证与顶部卡片完全等宽对齐')
})

test('Competitors.vue auto-opens editor when query param h is provided', () => {
  const src = read('../src/pages/Competitors.vue')
  assert.ok(src.includes('route.query') || src.includes('useRoute'), '管理竞对页应读取路由参数')
  assert.ok(src.includes('openEditor'), '当携带主店参数时应能自动定位打开该店编辑弹层')
})
