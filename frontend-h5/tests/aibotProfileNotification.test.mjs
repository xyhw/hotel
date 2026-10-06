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

test('独立页注册了 /robot-notice 与 /notify-settings 路由', () => {
  const src = read('../src/router/index.ts')
  assert.ok(src.includes("/robot-notice"), '路由应注册 /robot-notice')
  assert.ok(src.includes('RobotNotice'), '应懒加载 RobotNotice 页面')
  assert.ok(src.includes('/notify-settings'), '路由应注册告警通知独立页 /notify-settings')
  assert.ok(src.includes('NotifySettings'), '应懒加载 NotifySettings 页面')
})

test('RobotNotice 页面提供智能机器人卡片与消息通知卡片(双线:交互+通知)', () => {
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
  // 双线架构:组织共享机器人区块 + webhook 通知配置
  assert.ok(src.includes('组织共享机器人'), '应有组织共享机器人区块')
  assert.ok(src.includes('hasSharedBot'), '应感知组织共享机器人可用性')
  assert.ok(src.includes('sharedBots'), '应区分我的机器人/组织共享机器人')
  assert.ok(src.includes('配置通知'), '应有配置通知(webhook)入口')
  assert.ok(src.includes('启用交互'), '应有启用交互(口令)入口')
  assert.ok(src.includes('updateBindingWebhook'), '应调用 webhook 设置接口')
  assert.ok(src.includes('webhook 地址或 36 位 Key'), 'webhook 输入应同时支持地址与裸 Key')
  // 一群多店:通知线共用 webhook + 交互线切换当前门店
  assert.ok(src.includes('多家门店可共用同一个群'), '应说明多店可共用同一 webhook')
  assert.ok(src.includes('本群酒店'), '应引导群内查看本群门店')
  assert.ok(src.includes('切换 2'), '应引导群内切换当前门店')
})

test('通知行展示双维度状态:通知(webhook)/交互(机器人激活)', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('notifyReady'), '应有通知就绪判定')
  assert.ok(src.includes('interactReady'), '应有交互就绪判定')
  assert.ok(src.includes('双通道就绪'), '双维度均就绪时应展示双通道就绪')
  assert.ok(src.includes('清除群通知'), '应支持清除 webhook(仅清通知不动交互)')
})

test('Webhook 连通性自验证:保存后自动发测试消息 + 手动测试按钮', () => {
  const page = read('../src/pages/RobotNotice.vue')
  assert.ok(page.includes('testBindingWebhook'), '应调用 webhook 测试发送接口')
  assert.ok(page.includes('发送测试消息'), '弹窗应提供手动「发送测试消息」按钮')
  assert.ok(page.includes('await testWebhook(true)'), '保存成功后应自动发一条测试消息(群里亲见才算打通)')
  const svc = read('../src/services/aibot.ts')
  assert.ok(svc.includes('webhook/test'), '服务层应覆盖 webhook 测试接口')
})

test('口令引导话术正确:群里 @机器人 绑定 HR-XXXXXX', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('@机器人 绑定'), '必须给出群里绑定话术')
  assert.ok(src.includes('复制指令') || src.includes('复制口令'), '必须提供一键复制命令/口令')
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

test('告警通知独立页提供全局企微策略与播报频率', () => {
  const notify = read('../src/pages/NotifySettings.vue')
  assert.ok(notify.includes('alertPushMode'), '应保存全局告警策略')
  assert.ok(notify.includes('仅私聊'), '支持仅私聊模式')
  assert.ok(notify.includes('群 + 私聊'), '支持群聊加私聊模式')
  assert.ok(notify.includes('告警记录始终保存在应用内'), '应用内记录是基础能力且始终保留')
  assert.equal((notify.match(/title="通知方式"/g) || []).length, 0, '旧通知方式重复区块应移除')
  assert.ok(!notify.includes('应用内(关闭群推送)'), '应用内不可作为可选外部通知策略')
  assert.ok(notify.includes('scrapeNotifyMode'), '应保留采集播报设置')
  const settings = read('../src/pages/Settings.vue')
  assert.ok(!settings.includes('updateNotificationConfig'), '账户安全页不应包含通知配置逻辑')
})

test('逐门店告警策略支持继承、仅私聊与群加私聊', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('setBindingAlertMode'), '应持久化逐店策略')
  assert.ok(src.includes('跟随全局默认'), '门店可以继承全局策略')
  assert.ok(src.includes('告警通知'), '门店行应显示告警策略')
  assert.ok(src.includes('先发本店绑定群'), '双通模式说明应明确使用门店 Webhook')
  assert.ok(src.includes('请先为该门店配置群 Webhook'), '未绑定群时阻止选择群加私聊')
})

test('机器人名称必填并用于群互动提示', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('v-model="botForm.label"'), '机器人名称由配置表单管理')
  assert.ok(src.includes('required'), '机器人名称标为必填')
  assert.ok(src.includes('请填写机器人名称'), '保存前校验机器人名称')
  assert.ok(src.includes('webhookState.botLabel'), '群配置提示使用绑定的机器人名称')
})

test('机器人凭证管理按角色分流:普通用户只看通知与共享机器人', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('isAdmin'), '页面应判定管理员角色')
  assert.ok(src.includes('getProfile'), '应从 profile 取角色')
  assert.ok(src.includes('v-if="isAdmin"'), '添加机器人按钮与创建说明应仅管理员可见')
  assert.ok(src.includes('群内交互机器人'), '普通用户无共享机器人时应说明现状而非留白')
  assert.ok(src.includes('群不可用时由私聊兜底'), '应说明群通知失败时的私聊保障行为')
  assert.ok(src.includes('告警推送走群通知 · 群内互动走智能机器人'), '副标题应为用户语言,不含开发术语')
})

test('机器人分配收归后台:H5 展示组内共享与全站共享双形态', () => {
  const src = read('../src/pages/RobotNotice.vue')
  // H5 弹窗不再持有共享开关(多组织场景下统一由后台「机器人分组」分配,防误开全站共享)
  assert.ok(!src.includes('v-model="botForm.shared"'), 'H5 弹窗不应再有组织共享开关')
  assert.ok(src.includes('组内共享'), '共享标签应支持组内共享形态')
  assert.ok(src.includes('全站共享'), '共享标签应支持全站共享(存量)形态')
  assert.ok(src.includes('groupName'), '机器人信息应消费后端 groupName')
})

test('我的页有告警通知入口,直达独立页', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes('title="告警通知"'), '我的页应直接出现告警通知')
  assert.ok(src.includes('to="/notify-settings"'), '告警通知直达独立页,不再进账户安全页')
})

test('群通知页展示 webhook 推送失败红字', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('row.binding?.lastError'), '酒店行应展示绑定级 lastError')
  assert.ok(src.includes('通道异常'), '红字应标明是通道异常而非机器人连接失败')
})

test('aibot 服务层覆盖机器人CRUD与绑定CRUD与webhook配置', () => {
  assert.ok(existsSync(new URL('../src/services/aibot.ts', import.meta.url)), '应存在 aibot 服务层')
  const src = read('../src/services/aibot.ts')
  for (const api of ['/api/aibot/bots', '/api/aibot/bindings']) {
    assert.ok(src.includes(api), `服务层应覆盖 ${api}`)
  }
  assert.ok(src.includes('updateBindingWebhook'), '服务层应提供 webhook 设置/清除接口')
  assert.ok(src.includes("patch(`/api/aibot/bindings/"), 'webhook 接口应为 PATCH')
  assert.ok(src.includes('canManage'), '机器人信息应含 canManage 管理权标志')
  assert.ok(src.includes('shared'), '机器人信息应含 shared 共享标志')
})
