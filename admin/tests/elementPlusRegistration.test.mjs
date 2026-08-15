import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const mainSource = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')

describe('element plus registration', () => {
  it('does not register the full Element Plus plugin', () => {
    assert.equal(mainSource.includes("import ElementPlus from 'element-plus'"), false)
    assert.equal(mainSource.includes('app.use(ElementPlus'), false)
  })

  it('does not register the full icon pack', () => {
    assert.equal(mainSource.includes("import * as ElementPlusIconsVue from '@element-plus/icons-vue'"), false)
    assert.equal(mainSource.includes('Object.entries(ElementPlusIconsVue)'), false)
  })
})
