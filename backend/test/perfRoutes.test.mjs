import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const alertsRouteSource = readFileSync(new URL('../src/routes/alerts.mjs', import.meta.url), 'utf8')
const monitorRouteSource = readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8')

describe('performance-oriented routes', () => {
  it('exposes an alert summary endpoint for lightweight count loading', () => {
    assert.equal(alertsRouteSource.includes("router.get('/summary'"), true)
    assert.equal(alertsRouteSource.includes('buildAlertSummaryQuery'), true)
  })

  it('supports trend-included monitor status responses', () => {
    assert.equal(monitorRouteSource.includes('includeTrend'), true)
    assert.equal(monitorRouteSource.includes('sparkline'), true)
    assert.equal(monitorRouteSource.includes("status === 'active'"), true)
  })
})
