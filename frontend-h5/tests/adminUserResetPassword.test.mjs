// frontend-h5/tests/adminUserResetPassword.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('AdminUsers.vue implements reset password to 123456 with confirmation', () => {
  const src = read('../src/pages/AdminUsers.vue')
  // 必须引入 changeUserPassword
  assert.ok(src.includes('changeUserPassword'), '应引入 changeUserPassword API')
  // 必须包含重置密码为 123456 的按钮与文案
  assert.ok(src.includes('123456'), '应包含重置密码为 123456 的功能')
  // 必须包含防误触二次确认
  assert.ok(src.includes('showConfirmDialog') || src.includes('confirm'), '重置密码应进行二次确认')
})
