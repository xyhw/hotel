// frontend-h5/tests/decisionHub.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('DecisionHub implements integrated revenue action cards without tab fragmentation', () => {
  assert.ok(existsSync(new URL('../src/pages/DecisionHub.vue', import.meta.url)), '缺少 DecisionHub.vue')
  const src = read('../src/pages/DecisionHub.vue')

  // 1. 废除生硬的 Tab 割裂
  assert.ok(!src.includes('van-tabs'), '决策中心应采用一体化决策流，废弃生硬的 van-tabs')

  // 2. 主酒店上下文与切换器
  assert.ok(src.includes('hotelContext') || src.includes('currentHotelId'), '应引入全局主酒店上下文')
  assert.ok(src.includes('showPicker') || src.includes('selectHotel'), '应支持切换主酒店')

  // 3. 核心卡片行动流（紧急应对、机会拦截、AI研判）
  assert.ok(src.includes('action-card') || src.includes('decision-card') || src.includes('actionCards'), '应包含收益行动卡片流')

  // 4. 动作闭环（处理/忽略）
  assert.ok(src.includes('handleAlert') || src.includes('resolve') || src.includes('doAction'), '应支持直接标记已处理或执行操作')
})
