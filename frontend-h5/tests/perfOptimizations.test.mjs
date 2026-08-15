import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const homeSource = readFileSync(new URL('../src/pages/Home.vue', import.meta.url), 'utf8')
const profileSource = readFileSync(new URL('../src/pages/Profile.vue', import.meta.url), 'utf8')
const monitorListSource = readFileSync(new URL('../src/pages/MonitorList.vue', import.meta.url), 'utf8')

describe('frontend perf optimizations', () => {
  it('uses alert summary counts instead of fetching full alert lists on home/profile', () => {
    assert.equal(homeSource.includes('getAlertSummary'), true)
    assert.equal(profileSource.includes('getAlertSummary'), true)
  })

  it('avoids per-hotel history N+1 requests in monitor list', () => {
    assert.equal(monitorListSource.includes('getHistory('), false)
    assert.equal(monitorListSource.includes('includeTrend: true'), true)
  })
})
