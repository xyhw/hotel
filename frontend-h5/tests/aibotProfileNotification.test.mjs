// frontend-h5/tests/aibotProfileNotification.test.mjs
// 契约测试:机器人与消息通知入口收敛为「我的」下的独立菜单页(/robot-notice),
// 一店一群,支持扫码/口令引导,弹窗 teleport 到 body 防被 tabbar 遮挡。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('模板与 script 交叉引用完整:模板引用的每个符号在 script 中存在', () => {
  // 2026-10-17 事故教训:feishuConnText 在模板引用但 script 缺失,管理员加载飞书应用列表后
  // 重渲染 TypeError 中断,后续所有响应式更新(弹窗内容)全部空白。此类「模板幽灵引用」
  // 编译期不报错、契约文本断言也拦不住,必须做符号级交叉验证。
  const raw = read('../src/pages/RobotNotice.vue')
  const tpl = raw.slice(0, raw.indexOf('\n<script'))
  const script = raw.slice(raw.indexOf('\n<script'))
  const ids = new Set()
  const collect = (re) => { let m; while ((m = re.exec(tpl))) { const t = m[1].match(/^[a-zA-Z_$][\w$]*/); if (t) ids.add(t[0]) } }
  collect(/@[a-z-]+="([a-zA-Z_$][\w$.]*)/g)
  collect(/(?:v-if|v-else-if|v-show|v-model(?::[\w-]+)?)="\s*([a-zA-Z_$][\w$.]*)/g)
  collect(/\{\{\s*([a-zA-Z_$][\w$.]*)/g)
  collect(/:[\w-]+="\s*([a-zA-Z_$][\w$.]*)/g)
  const locals = new Set()
  let lv; const lvRe = /v-for="\s*\(?\s*([\w$, ]+?)\s*\)?\s+(?:in|of)\s/g
  while ((lv = lvRe.exec(tpl))) lv[1].split(',').forEach((v) => { const t = v.trim(); if (t) locals.add(t) })
  const GL = new Set(['true', 'false', 'null', 'undefined', 'Math', 'Date', 'String', 'Number', 'Boolean', 'JSON', 'window', 'console', 'router', 'route'])
  const missing = [...ids].filter((n) => !locals.has(n) && !GL.has(n) && !script.includes(n))
  assert.deepEqual(missing.sort(), [], `模板引用但 script 未定义(渲染时 TypeError 中断): ${missing.join(', ')}`)
})

test('私聊配对以卡片式两步向导选择机器人,用户永不盲配', () => {
  const src = read('../src/pages/RobotNotice.vue')
  // 2026-10-17 UX 事故：后端返回 [企微,飞书] 企微排第一，默认选中企微且原生 select 下拉
  // 极度隐蔽（用户反馈「没有选择机器人的页面」）——口令静默发给了企微机器人。
  // 参照「我的门店」先选择后配置的模式，重构为卡片式两步向导。
  assert.ok(src.includes('① 选机器人'), '应有意口语化的选机器人标题')
  assert.ok(src.includes('② 发口令给它'), '应有发口令步骤标题')
  assert.ok(src.includes('pair-bot-card'), '机器人应以卡片列表呈现')
  assert.ok(src.includes('@click="identityBotIndex = i"'), '点击卡片选中机器人')
  assert.ok(!src.includes('<select'), '原生 select 应移除（隐蔽是事故根源）')
  assert.ok(src.includes('口令将发给'), '应明示口令发给哪台机器人')
  assert.ok(src.includes('不用加机器人'), '飞书卡片应说人话：不用加机器人')
  assert.ok(src.includes('已经在公司里了'), '企微卡片应说人话：机器人已在公司里')
})

test('「我的」页提供独立菜单入口,不再内嵌机器人卡片', () => {
  const src = read('../src/pages/Profile.vue')
  assert.ok(src.includes('我的通知'), '「我的」菜单应有我的通知入口')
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

test('通知页三页签信息架构:私聊/群通知/机器人分 tab', () => {
  assert.ok(existsSync(new URL('../src/pages/RobotNotice.vue', import.meta.url)), '应存在独立页 RobotNotice.vue')
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('我的通知'), '页面标题应为我的通知（用户任务视角）')
  assert.ok(src.includes('告警、查价、AI 建议，直接发到你的聊天里'), '副标题应以用户收益说话而非系统术语')
  // 2026-10-17 拍板重构：三段式平铺改为 van-tabs 三页签，机器人按需可见。
  assert.ok(src.includes('<van-tabs'), '应有 van-tabs 页签容器')
  assert.ok(src.includes('title="私聊通知"'), '应有私聊通知页签')
  assert.ok(src.includes('title="群通知"'), '应有群通知页签')
  assert.ok(src.includes('title="机器人"'), '应有机器人页签')
  const pairIdx = src.indexOf('title="私聊通知"')
  const groupIdx = src.indexOf('title="群通知"')
  const robotIdx = src.indexOf('title="机器人"')
  assert.ok(pairIdx > -1 && groupIdx > pairIdx && robotIdx > groupIdx, '页签顺序:私聊 > 群通知 > 机器人')
})

test('私聊通知支持多平台身份并列:「全部选择」与各自解绑', () => {
  const src = read('../src/pages/RobotNotice.vue')
  // 2026-10-17 拍板:「全部选择」=企微+飞书双平台都收，已配对身份并列展示、
  // 各自解绑；向导只列未配对平台的机器人（防重复配对，换绑先解）。
  assert.ok(src.includes('activeIdentities'), '应支持多身份并列展示')
  assert.ok(src.includes('handleUnpairIdentity(it)'), '每个已配对身份应独立解绑')
  assert.ok(src.includes('pairableBots'), '向导应过滤已配对平台的机器人')
})

test('群通知多店先选门店,单店直配', () => {
  const src = read('../src/pages/RobotNotice.vue')
  // 2026-10-17 拍板:参照「我的门店」模式，多店用户先选门店再进该店配置；
  // 单店直接配置。单店与选中店复用同一套配置渲染（displayRows）。
  assert.ok(src.includes('selectedHotelRow'), '应有选中门店状态')
  assert.ok(src.includes('选择门店'), '多店应有选择门店标题')
  assert.ok(src.includes('返回门店列表'), '应支持返回列表')
  assert.ok(src.includes('displayRows'), '单店与选中店应复用同一配置渲染')
})

test('私聊通知与群通知功能完整(配对/绑定/webhook)', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('listHotelBindings'), '应调用群绑定列表接口')
  assert.ok(src.includes('createBinding'), '应支持创建酒店通知群绑定')
  assert.ok(src.includes('regenerateBindingCode'), '应支持重新生成口令')
  assert.ok(src.includes('deleteBinding'), '应支持解绑')
  // 2026-10-17 架构调整：机器人凭证（企微 BotID/Secret、飞书 AppID/AppSecret）收归运营后台，
  // 用户侧只做通知配置与单聊配对，不再出现添加/更换/删除凭证的表单。
  assert.ok(!src.includes('addBot') && !src.includes('updateBot') && !src.includes('deleteBot'), '用户侧不应再管理企微机器人凭证')
  assert.ok(!src.includes('createFeishuApp') && !src.includes('deleteFeishuApp'), '用户侧不应再管理飞书应用凭证')
  assert.ok(src.includes('运营后台 → 机器人管理'), '用户侧应指路后台配置机器人')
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

test('机器人凭证表单已迁至运营后台，Secret 输入为密文', () => {
  // 2026-10-17：凭证表单从用户侧 RobotNotice 迁到后台 AdminRobots，仅管理员可见
  const admin = read('../src/pages/AdminRobots.vue')
  assert.ok(admin.includes('type="password"'), 'Secret 输入框应为密码类型')
  assert.ok(admin.includes('BotID'), '应说明 BotID 来源')
  assert.ok(admin.includes('App Secret'), '飞书分支应有 App Secret 字段')
  assert.ok(admin.includes('企微机器人') && admin.includes('飞书机器人'), '后台应支持下拉切换企微/飞书')
  assert.ok(admin.includes("platform === 'wecom'"), '应按平台分流渲染（企微分支）')
  assert.ok(admin.includes('v-else'), '应按平台分流渲染（飞书分支用 v-else）')
  assert.ok(admin.includes('reconnectFeishuApp'), '飞书分支应支持长连接重连')
  const user = read('../src/pages/RobotNotice.vue')
  assert.ok(!user.includes('type="password"'), '用户侧不应再有凭证输入框')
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
  // 未绑定群/无群通道时的阻止与反馈由决策守卫统一负责（2026-10-16 起文案从 .vue 移入守卫，
  // 修复无绑定门店静默失败 bug）。此处同时验证接线存在与文案真实来源。
  assert.ok(src.includes('resolveAlertModeAction'), '选择策略应经决策守卫（禁止静默失败）')
  const guard = read('../src/utils/alertModeGuard.js')
  assert.ok(guard.includes('请先为该门店配置群 Webhook'), '未绑定群时阻止选择群加私聊')
})

test('机器人名称必填（后台）并用于群互动提示（用户侧）', () => {
  // 名称必填校验随凭证表单迁至后台
  const admin = read('../src/pages/AdminRobots.vue')
  assert.ok(admin.includes('botForm.label') || admin.includes('wecomForm.label'), '机器人名称由后台配置表单管理')
  assert.ok(admin.includes('请填写机器人名称') || admin.includes('请填写应用名称'), '保存前校验名称非空')
  // 用户侧群配置提示仍使用绑定的机器人名称
  const user = read('../src/pages/RobotNotice.vue')
  assert.ok(user.includes('webhookState.botLabel'), '群配置提示使用绑定的机器人名称')
})

test('机器人页签按需展示:普通用户无共享机器人时隐藏', () => {
  const src = read('../src/pages/RobotNotice.vue')
  assert.ok(src.includes('isAdmin'), '页面应判定管理员角色')
  assert.ok(src.includes('getProfile'), '应从 profile 取角色')
  assert.ok(src.includes('运营后台 → 机器人管理'), '管理员指路后台配置机器人')
  // 2026-10-17 拍板重构：机器人信息从折叠卡迁移为第三页签，van-tab 的 v-if 按需渲染，
  // 普通用户无共享机器人时整页签隐藏，动线收敛到私聊配对。
  assert.ok(src.includes('title="机器人" v-if="sharedBots.length || isAdmin || ownBots.length"'), '机器人页签应按需渲染')
  assert.ok(!src.includes('robotPanelOpen'), '折叠面板状态应随折叠卡一起移除')
  // 页签内保留：组织共享机器人（拉群二维码用）
  assert.ok(src.includes('组织共享机器人'), '页签内应有组织共享机器人区块')
  assert.ok(src.includes('hasSharedBot'), '应感知组织共享机器人可用性')
  assert.ok(src.includes('sharedBots'), '应区分我的机器人/组织共享机器人')
  assert.ok(src.includes('群不可用时由私聊兜底'), '应说明群通知失败时的私聊保障行为')
})

test('平台引导说人话:飞书不用加机器人,企微机器人已在公司里', () => {
  const src = read('../src/pages/RobotNotice.vue')
  // 2026-10-17 文案原则：不说机制（跨组织/同组织），说用户动作与结果。
  // 业务事实不变：企微机器人与用户同属一个组织；飞书机器人跨组织共享、免添加。
  assert.ok(src.includes('不用加机器人'), '飞书引导应说人话：不用加机器人')
  assert.ok(src.includes('已经在公司里了'), '企微引导应说人话：机器人已经在公司里')
  assert.ok(!src.includes('无需添加机器人'), '旧术语「无需添加机器人」应改为口语')
  assert.ok(!src.includes('同一企微组织'), '旧术语「同一企微组织」应改为口语')
  assert.ok(!src.includes('跨组织'), '机制词「跨组织」不应直接暴露给用户')
  assert.ok(!src.includes('官方飞书机器人已就绪'), '独立 banner 应合并进配对引导')
  assert.ok(!src.includes('scrollToPairCard'), 'banner 滚动引导随 banner 一起移除')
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
  // 2026-10-17 文案口语化：「通道异常」是机器视角，用户视角是「发送失败」
  assert.ok(src.includes('发送失败'), '红字应说人话：发送失败，而非机器视角的通道异常')
  assert.ok(!src.includes('通道异常'), '机器视角术语「通道异常」应替换')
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
