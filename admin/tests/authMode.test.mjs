import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const loginViewSource = readFileSync(new URL('../src/views/Login.vue', import.meta.url), 'utf8')
const authApiSource = readFileSync(new URL('../src/api/auth.js', import.meta.url), 'utf8')

describe('admin auth mode', () => {
  it('uses credential login instead of dev-login or wx-login', () => {
    assert.equal(loginViewSource.includes('/auth/dev-login'), false)
    assert.equal(loginViewSource.includes('/auth/wx-login'), false)
    assert.equal(authApiSource.includes("/auth/login"), true)
  })

  it('asks for account and password on the login page', () => {
    assert.equal(loginViewSource.includes('v-model="form.account"'), true)
    assert.equal(loginViewSource.includes('v-model="form.password"'), true)
  })
})
