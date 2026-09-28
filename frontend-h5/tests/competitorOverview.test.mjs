// frontend-h5/tests/competitorOverview.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('hotelContext store exports current hotel state and sync helpers', () => {
  assert.ok(existsSync(new URL('../src/store/hotelContext.ts', import.meta.url)), '缺少 hotelContext.ts 文件')
  const src = read('../src/store/hotelContext.ts')
  assert.ok(src.includes('currentHotelId'), '应导出 currentHotelId')
  assert.ok(src.includes('setCurrentHotelId'), '应导出 setCurrentHotelId')
  assert.ok(src.includes('localStorage'), '应支持 localStorage 持久化')
})

test('CompetitorOverviewList component renders revenue metrics without distance', () => {
  assert.ok(existsSync(new URL('../src/components/CompetitorOverviewList.vue', import.meta.url)), '缺少 CompetitorOverviewList.vue')
  const src = read('../src/components/CompetitorOverviewList.vue')
  // 必须包含的核心收益指标
  assert.ok(src.includes('minPrice'), '应展示起步价')
  assert.ok(src.includes('gap'), '应展示与我店价差')
  assert.ok(src.includes('soldOutRate') || src.includes('stock'), '应展示售罄率或房量库存状态')
  assert.ok(src.includes('changesToday') || src.includes('changeCount') || src.includes('adjust'), '应展示今日调价频次')
  // 明确排除 distance 标签
  assert.ok(!src.includes('distance'), '竞争圈概览行不应展示距离标签')
})

test('CompetitorHub integrates hotel switcher and competitor overview list', () => {
  const src = read('../src/pages/CompetitorHub.vue')
  assert.ok(src.includes('CompetitorOverviewList'), '应引入并使用 CompetitorOverviewList 组件')
  assert.ok(src.includes('hotelContext') || src.includes('currentHotelId'), '应使用全局或主店上下文')
  assert.ok(src.includes('showPicker') || src.includes('selectHotel') || src.includes('picker'), '竞争圈页面应支持切换主酒店')
  assert.ok(src.includes('to="/circle/manage"') || src.includes('manage'), '应保留管理竞对入口')
})
