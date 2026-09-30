// frontend-h5/tests/aibotProfileNotification.test.mjs
// 契约测试:机器人与消息通知的入口在「我的」模块,一店一群,支持扫码/口令引导。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('我的模块提供智能机器人卡片与消息通知卡片', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes('智能机器人'), '「我的」应有智能机器人入口')
  assert.ok(src.includes('消息通知'), '「我的」应有消息通知(按酒店)入口')
  assert.ok(src.includes('listHotelBindings'), '应调用群绑定列表接口')
  assert.ok(src.includes('addBot'), '应支持添加机器人')
  assert.ok(src.includes('createBinding'), '应支持创建酒店通知群绑定')
  assert.ok(src.includes('regenerateBindingCode'), '应支持重新生成口令')
  assert.ok(src.includes('deleteBinding'), '应支持解绑')
})

test('口令引导话术正确:群里 @机器人 绑定 HR-XXXXXX', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes('@机器人 绑定'), '必须给出群里绑定话术')
  assert.ok(src.includes('复制口令'), '必须提供一键复制口令')
})

test('二维码能力:用机器人分享链接渲染二维码(扫码添加)', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes("from 'qrcode'"), '应使用 qrcode 渲染机器人二维码')
  assert.ok(src.includes('toDataURL'), '二维码应以 data URL 渲染')
  assert.ok(src.includes('shareLink'), '二维码内容来自机器人 shareLink')
})

test('机器人凭证只在创建/更换时输入,Secret 输入为密文', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes('type="password"'), 'Secret 输入框应为密码类型')
  assert.ok(src.includes('BotID'), '应说明 BotID 来源')
})

test('settings 通知方式支持智能机器人(aibot)选项', () => {
  const src = read('../src/pages/Settings.vue')
  assert.ok(src.includes("saveChannel('aibot')"), '通知方式弹窗应有智能机器人选项')
  assert.ok(src.includes('aibotActiveCount'), '应展示已激活通知群数量')
})

test('aibot 服务层覆盖机器人CRUD与绑定CRUD', () => {
  assert.ok(existsSync(new URL('../src/services/aibot.ts', import.meta.url)), '应存在 aibot 服务层')
  const src = read('../src/services/aibot.ts')
  for (const api of ['/api/aibot/bots', '/api/aibot/bindings']) {
    assert.ok(src.includes(api), `服务层应覆盖 ${api}`)
  }
})