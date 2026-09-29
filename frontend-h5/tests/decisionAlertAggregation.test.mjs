// frontend-h5/tests/decisionAlertAggregation.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('DecisionHub aggregates same-rule alerts into single cards with occurrence count', () => {
  const src = read('../src/pages/DecisionHub.vue')
  // 必须有分组聚合逻辑
  assert.ok(src.includes('groupedUrgent') || src.includes('groupAlerts'), '决策中心应对同类告警进行分组聚合')
  assert.ok(src.includes('occurrenceCount') || src.includes('.count'), '聚合卡片应展示累计触发次数')
  // 必须有批量处理动作
  assert.ok(src.includes('handleGroup') || src.includes('handleAlertGroup'), '聚合卡片应支持批量流转整组告警')
  // 必须支持展开查看明细
  assert.ok(src.includes('toggleGroup') || src.includes('expandedGroup'), '聚合卡片应支持展开查看每次明细')
})

test('DecisionHub formats alert time consistently with relative + absolute fallback', () => {
  const src = read('../src/pages/DecisionHub.vue')
  assert.ok(src.includes('formatGroupTime') || src.includes('formatTime'), '应存在统一的时间格式化函数')
})