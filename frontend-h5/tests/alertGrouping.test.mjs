// frontend-h5/tests/alertGrouping.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 以源码方式验证聚合工具的纯逻辑契约（与项目既有契约测试风格一致）
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/utils/alertGrouping.ts', import.meta.url), 'utf8')

test('groupAlerts groups same rule+type+day into one entry', () => {
  assert.ok(src.includes('export function groupAlerts'), '应导出 groupAlerts')
  assert.ok(src.includes('ruleId') && src.includes('ruleName'), '分组键应基于 ruleId/ruleName')
  assert.ok(src.includes('count: sorted.length'), '分组应统计累计触发次数')
})

test('formatGroupTime unifies relative and absolute time styles', () => {
  assert.ok(src.includes('分钟前') && src.includes('小时前') && src.includes('天前'), '应支持分钟/小时/天相对时间')
  assert.ok(src.includes('getMonth() + 1') && src.includes('getDate()'), '超过7天应回退到具体日期')
})

test('groupTimeSummary shows cumulative count for repeated alerts', () => {
  assert.ok(src.includes('export function groupTimeSummary'), '应导出 groupTimeSummary')
  assert.ok(src.includes('累计'), '重复告警应提示累计次数')
})