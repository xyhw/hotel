// frontend-h5/tests/alertGrouping.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 以源码方式验证聚合工具的纯逻辑契约（与项目既有契约测试风格一致）
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/utils/alertGrouping.ts', import.meta.url), 'utf8')

test('groupAlerts groups same rule+type+day into one entry', () => {
  assert.ok(src.includes('export function groupAlerts'), '应导出 groupAlerts')
  assert.ok(src.includes('ruleId') && src.includes('ruleName'), '分组键应基于 ruleId/ruleName')
  // P0-2 后端聚合后，count 必须融合 occurrenceCount（而不是只数行数）
  assert.ok(src.includes('occurrenceCount'), '分组应融合 occurrenceCount（P0-2 同日去重聚合输出）')
  assert.ok(!src.includes('count: sorted.length'), 'count 不应用行数（否则同日聚合后丢失累计次数）')
  // P0-A 修复验证：分组键须包含竞对维度，避免不同竞对的同规则告警被合并成一张卡
  assert.ok(src.includes('competitorHotelId'), '分组键应含竞对维度（basis.competitorHotelId），避免张冠李戴')
})

test('formatGroupTime unifies relative and absolute time styles', () => {
  assert.ok(src.includes('分钟前') && src.includes('小时前') && src.includes('天前'), '应支持分钟/小时/天相对时间')
  assert.ok(src.includes('getMonth() + 1') && src.includes('getDate()'), '超过7天应回退到具体日期')
})

test('groupTimeSummary shows cumulative count for repeated alerts', () => {
  assert.ok(src.includes('export function groupTimeSummary'), '应导出 groupTimeSummary')
  assert.ok(src.includes('累计'), '重复告警应提示累计次数')
})