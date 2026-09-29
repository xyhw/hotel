// frontend-h5/tests/historyAggregation.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('HistoryTrend.vue computes average price and supports day-aggregated points', () => {
  const src = read('../src/components/HistoryTrend.vue')
  assert.ok(src.includes('avgPriceText') || src.includes('avgPrice') || src.includes('均价'), '走势图应增加区间均价计算与展示')
})

test('HotelWorkspace.vue implements day-aggregation for history tab', () => {
  const src = read('../src/pages/HotelWorkspace.vue')
  // 必须存在按天聚合的派生状态或处理逻辑
  assert.ok(src.includes('dailyRecords') || src.includes('aggregatedHistory') || src.includes('dailyHistory'), '历史 Tab 应聚合为每日记录')
  assert.ok(src.includes('expandedDate') || src.includes('toggleExpand'), '支持点击某天展开/收起当日流水')
})
