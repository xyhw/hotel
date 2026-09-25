// tests/v2Navigation.test.mjs —— 断言新导航与新路由结构（读源码字符串断言风格）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const appVue = read('../src/App.vue')
const router = read('../src/router/index.ts')

test('v2 bottom navigation has five items with competitor circle and decision hub', () => {
  for (const label of ['首页', '我的酒店', '竞争圈', '决策中心', '我的']) {
    assert.ok(appVue.includes(`>${label}</van-tabbar-item>`), `缺少导航项 ${label}`)
  }
  assert.ok(!appVue.includes('>预警</van-tabbar-item>'), '旧导航项 预警 应移除')
  assert.ok(!appVue.includes('>AI建议</van-tabbar-item>'), '旧导航项 AI建议 应移除')
})

test('v2 routes register new hub pages and redirect legacy paths', () => {
  assert.ok(router.includes(`path: '/hotel'`), '缺少 /hotel 路由')
  assert.ok(router.includes('HotelWorkspace'), '缺少 HotelWorkspace 组件引用')
  assert.ok(router.includes(`path: '/circle'`), '缺少 /circle 路由')
  assert.ok(router.includes('CompetitorHub'), '缺少 CompetitorHub 组件引用')
  assert.ok(router.includes(`path: '/decision'`), '缺少 /decision 路由')
  assert.ok(router.includes('DecisionHub'), '缺少 DecisionHub 组件引用')
  // 旧路由重定向
  assert.ok(router.includes(`{ path: '/monitors', redirect: '/hotel' }`), '/monitors 未重定向')
  assert.ok(router.includes(`{ path: '/alerts', redirect: '/decision' }`), '/alerts 未重定向')
  assert.ok(router.includes(`{ path: '/analytics', redirect: '/decision' }`), '/analytics 未重定向')
  assert.ok(router.includes(`{ path: '/competitors', redirect: '/circle' }`), '/competitors 未重定向')
})
