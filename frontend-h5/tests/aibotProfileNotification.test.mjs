// frontend-h5/tests/aibotProfileNotification.test.mjs
// 契约测试:机器人与消息通知入口收敛为「我的」下的独立菜单页(/robot-notice),
// 一店一群,支持扫码/口令引导,弹窗 teleport 到 body 防被 tabbar 遮挡。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('「我的」页提供独立菜单入口,不再内嵌机器人卡片', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes('智能机器人与群通知'), '「我的」菜单应有智能机器人与群通知入口')
  assert.ok(src.includes('to="/robot-notice"'), '入口应跳转独立页 /robot-notice')
  assert.ok(!src.includes('＋ 添加机器人'), '添加机器人按钮应已迁移到独立页')
  assert.ok(!src.includes('listHotelBindings'), '「我的」页不再直接拉取绑定数据,保持轻量')
})

test('独立页注册了 /robot-notice 路由', () => {
  const src = read('../src/router/index.ts')
  assert.ok(src.includes("/robot-notice"), '路由应注册 /robot-notice')
  assert.ok(src.includes('RobotNotice'), '应懒加载 RobotNotice 页面')
})

test('RobotNotice 页面提供智能机器人卡片与消息通知卡片', () => {
  assert.ok(existsSync(new URL('../src/pages/RobotNotice.vue', import.meta.url)), '应存在独立页 RobotNotice.vue')
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('智能机器人'), '应有智能机器人卡片')
  assert.ok(src.includes('消息通知 · 一店一群'), '应有消息通知(按酒店)卡片')
  assert.ok(src.includes('listHotelBindings'), '应调用群绑定列表接口')
  assert.ok(src.includes('addBot'), '应支持添加机器人')
  assert.ok(src.includes('createBinding'), '应支持创建酒店通知群绑定')
  assert.ok(src.includes('regenerateBindingCode'), '应支持重新生成口令')
  assert.ok(src.includes('deleteBinding'), '应支持解绑')
  assert.ok(src.includes('更换凭证'), '应支持更换机器人凭证')
  assert.ok(src.includes('删除'), '应支持删除机器人')
})

test('口令引导话术正确:群里 @机器人 绑定 HR-XXXXXX', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('@机器人 绑定'), '必须给出群里绑定话术')
  assert.ok(src.includes('复制口令'), '必须提供一键复制口令')
})

test('二维码能力:用机器人分享链接渲染二维码(扫码添加)', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes("from 'qrcode'"), '应使用 qrcode 渲染机器人二维码')
  assert.ok(src.includes('toDataURL'), '二维码应以 data URL 渲染')
  assert.ok(src.includes('shareLink'), '二维码内容来自机器人 shareLink')
})

test('机器人凭证只在创建/更换时输入,Secret 输入为密文', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('type="password"'), 'Secret 输入框应为密码类型')
  assert.ok(src.includes('BotID'), '应说明 BotID 来源')
  assert.ok(!src.includes('botSecret: b.shareLink'), '编辑时 Secret 必须留空,不得用其他字段误填')
})

test('RobotNotice 所有弹窗 teleport 到 body(防被 tabbar 遮挡)', () => {
  const src = read('../src/pages/RobotNotice.vue')
  const popupCount = (src.match(/<van-popup/g) || []).length
  const teleportCount = (src.match(/teleport="body"/g) || []).length
  assert.ok(popupCount > 0, '页面应有弹窗')
  assert.equal(popupCount, teleportCount, '每个 van-popup 都必须带 teleport="body"')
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
