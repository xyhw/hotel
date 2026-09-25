import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const homeSource = readFileSync(new URL('../src/pages/Home.vue', import.meta.url), 'utf8')
const profileSource = readFileSync(new URL('../src/pages/Profile.vue', import.meta.url), 'utf8')
const workspaceSource = readFileSync(new URL('../src/pages/HotelWorkspace.vue', import.meta.url), 'utf8')

describe('frontend perf optimizations', () => {
  it('uses alert summary counts instead of fetching full alert lists on home/profile', () => {
    assert.equal(homeSource.includes('getAlertSummary'), true)
    assert.equal(profileSource.includes('getAlertSummary'), true)
  })

  it('avoids per-hotel history N+1 requests in hotel workspace', () => {
    // 列表视图不逐店拉历史；历史 Tab 仅为当前酒店单次懒加载
    assert.equal(workspaceSource.includes('getHistory('), true)
    assert.equal(workspaceSource.includes('historyLoadedHotelId'), true)
    assert.equal(workspaceSource.includes('includeTrend: true'), true)
  })
})
