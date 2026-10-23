// frontend-h5/tests/alertModeGuard.test.mjs
// 门店告警模式弹窗决策守卫的行为契约。
// 背景 bug：无群绑定的门店（仅 pending 绑定/未配 webhook）点任何选项都静默 return，
// 用户感知「无法选择仅私聊」（喜鹊倾城案例：只有一条 pending 群口令绑定，无 active 绑定）。
// 守卫原则：能存则存（save），不能存必须说清原因（toast/upgrade），禁止静默。

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveAlertModeAction } from '../src/utils/alertModeGuard.js'

test('无群绑定门店选「仅私聊」：给出「已生效」反馈而非静默（回归喜鹊倾城 bug）', () => {
  const d = resolveAlertModeAction({ mode: 'private', hasBinding: false, canGroup: true, groupReady: false })
  assert.equal(d.type, 'toast')
  assert.match(d.message, /仅发私聊|私聊/)
  assert.match(d.message, /生效/)
})

test('无群绑定门店选「跟随全局」：同样给出反馈而非静默', () => {
  const d = resolveAlertModeAction({ mode: null, hasBinding: false, canGroup: true, groupReady: false })
  assert.equal(d.type, 'toast')
  assert.ok(d.message.length > 0)
})

test('无群绑定门店选「群+私聊」：提示先配置群 Webhook', () => {
  const d = resolveAlertModeAction({ mode: 'both', hasBinding: false, canGroup: true, groupReady: false })
  assert.equal(d.type, 'toast')
  assert.match(d.message, /Webhook|群/)
})

test('免费版权益外选「群+私聊」：升级提示', () => {
  const d = resolveAlertModeAction({ mode: 'both', hasBinding: true, canGroup: false, groupReady: true })
  assert.equal(d.type, 'upgrade')
})

test('有群绑定选「仅私聊」：正常保存', () => {
  const d = resolveAlertModeAction({ mode: 'private', hasBinding: true, canGroup: true, groupReady: true })
  assert.equal(d.type, 'save')
})

test('有群绑定选「跟随全局」：正常保存（后端支持 null 恢复默认）', () => {
  const d = resolveAlertModeAction({ mode: null, hasBinding: true, canGroup: true, groupReady: true })
  assert.equal(d.type, 'save')
})

test('有群绑定 + 群就绪选「群+私聊」：正常保存', () => {
  const d = resolveAlertModeAction({ mode: 'both', hasBinding: true, canGroup: true, groupReady: true })
  assert.equal(d.type, 'save')
})

test('有群绑定但未配 Webhook 选「群+私聊」：提示先配置', () => {
  const d = resolveAlertModeAction({ mode: 'both', hasBinding: true, canGroup: true, groupReady: false })
  assert.equal(d.type, 'toast')
  assert.match(d.message, /Webhook/)
})
