import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const settingsViewSource = readFileSync(new URL('../src/views/Settings.vue', import.meta.url), 'utf8')
const defaultsSource = readFileSync(new URL('../src/settings/defaults.js', import.meta.url), 'utf8')

describe('admin theme settings', () => {
  it('exposes the ui theme preset toggle in settings', () => {
    assert.equal(settingsViewSource.includes("'ui.themePreset'"), true)
    assert.equal(settingsViewSource.includes('Editorial · 新版情报台'), true)
  })

  it('keeps a classic default preset in admin defaults', () => {
    assert.equal(defaultsSource.includes("uiThemePreset: 'classic'"), true)
  })
})
