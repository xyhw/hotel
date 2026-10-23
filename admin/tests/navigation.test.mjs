import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { adminModules, getAdminMenuPaths } from '../src/navigation/modules.js'

describe('admin navigation modules', () => {
  it('lists standalone settings-related modules as first-class pages', () => {
    assert.deepEqual(
      getAdminMenuPaths(),
      [
        '/dashboard',
        '/users',
        '/hotels',
        '/plans',
        '/credits',
        '/scrape',
        '/scrape-settings',
        '/alerts',
        '/orders',
        '/logs',
        '/ai-settings',
        '/mail-settings',
        '/wechat-settings',
        '/ctrip-login',
        '/robot-groups',
        '/feishu-apps',
        '/settings',
      ]
    )
  })

  it('does not treat settings as a tab host for ai or mail', () => {
    const ids = adminModules.map((item) => item.id)
    assert.ok(ids.includes('ai-settings'))
    assert.ok(ids.includes('mail-settings'))
    assert.ok(ids.includes('scrape-settings'))
    assert.ok(ids.includes('plans'))
    assert.ok(ids.includes('credits'))
    assert.ok(ids.includes('settings'))
  })
})
