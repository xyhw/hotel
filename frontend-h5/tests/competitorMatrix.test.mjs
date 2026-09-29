// frontend-h5/tests/competitorMatrix.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('CompetitorMatrix.vue implements sort options and robust price container', () => {
  const src = read('../src/components/CompetitorMatrix.vue')
  // 必须具备排序状态与按钮
  assert.ok(src.includes('sort') || src.includes('sortMode'), '应包含排序状态变量')
  assert.ok(src.includes('sortedRows'), '应包含派生出的排序列表 sortedRows')
  assert.ok(src.includes('line-clamp') || src.includes('webkit-line-clamp') || src.includes('flex'), '酒店名称应优化折行或弹性布局避免过早截断')
})
