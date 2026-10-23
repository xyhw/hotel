<template>
  <div class="page">
    <!-- 顶部说明 -->
    <div class="card head-card">
      <div class="title">机器人管理</div>
      <div class="sub">
        统一托管「企微智能机器人」与「飞书自建应用（对外共享机器人）」凭证。配置后系统自动建立长连接，
        用户在「智能机器人与群通知」页配对口令即可私聊查数据、收告警。
      </div>
    </div>

    <!-- 平台切换 -->
    <div class="card">
      <van-radio-group v-model="platform" direction="horizontal" class="platform-switch">
        <van-radio name="wecom">企微机器人</van-radio>
        <van-radio name="feishu">飞书机器人</van-radio>
      </van-radio-group>
      <div class="platform-hint">{{ platformHint }}</div>
    </div>

    <!-- ========== 企微机器人 ========== -->
    <template v-if="platform === 'wecom'">
      <div v-if="!loading && wecomBots.length === 0" class="card guide-card">
        <div class="guide-title">企微机器人接入（管理员操作一次，全量客户可用）</div>
        <ol class="guide-steps">
          <li>在企业微信管理后台「安全与管理 → 管理工具 → 智能机器人」创建机器人；</li>
          <li>创建时选择 <b>API 模式</b>并使用 <b>长连接</b>；</li>
          <li>复制 <b>BotID</b> 与 <b>Secret</b>，填入本页；</li>
          <li>机器人详情页「去使用」中可获取二维码/链接（永久有效），供用户添加入口。</li>
        </ol>
      </div>

      <div class="card">
        <van-skeleton v-if="loading" title :row="4" />
        <van-empty v-else-if="wecomBots.length === 0" description="暂无企微机器人，点击下方添加" />
        <div v-else class="app-list">
          <div v-for="bot in wecomBots" :key="bot.id" class="app-item">
            <div class="app-head">
              <div class="app-name">{{ bot.label || bot.botIdMasked }}</div>
              <van-tag :type="bot.status === 'active' ? 'success' : 'danger'" size="medium">
                {{ bot.status === 'active' ? '已启用' : '已停用' }}
              </van-tag>
              <van-tag v-if="bot.shared" type="primary" size="medium" style="margin-left: 6px">组织共享</van-tag>
            </div>
            <div class="app-meta mono">{{ bot.botIdMasked || bot.id }}</div>
            <div v-if="bot.groupName" class="app-row">
              <span class="label">分组</span>
              <span class="value">{{ bot.groupName }}</span>
            </div>
            <div v-if="bot.lastError" class="app-row">
              <span class="label">异常</span>
              <span class="value err">{{ bot.lastError }}</span>
            </div>
            <div class="app-ops">
              <van-button size="mini" plain type="primary" @click="openWecomEdit(bot)">更换 Secret</van-button>
              <van-button size="mini" plain type="danger" @click="handleWecomDelete(bot)">删除</van-button>
            </div>
          </div>
        </div>
        <van-button block type="primary" size="small" plain @click="openWecomAdd" style="margin-top: 10px">
          ＋ 添加企微机器人
        </van-button>
      </div>
    </template>

    <!-- ========== 飞书机器人 ========== -->
    <template v-else>
      <div v-if="!loading && feishuApps.length === 0" class="card guide-card">
        <div class="guide-title">🪽 飞书应用接入四步（管理员操作一次，全量客户可用）</div>
        <ol class="guide-steps">
          <li>在 <a href="https://open.feishu.cn/app" target="_blank" rel="noopener">飞书开发者后台</a> 创建「企业自建应用」，开启<b>机器人</b>能力；</li>
          <li>申请权限 <code>im:message:send_as_bot</code> 与 <code>im:message.p2p_msg:readonly</code>，事件订阅选<b>长连接</b>并订阅 <code>im.message.receive_v1</code>；</li>
          <li>创建版本时开启<b>对外共享</b>（个人实名认证即可），勾选「允许外部用户与机器人单聊」并选<b>免审核</b>；</li>
          <li>发布上线后，把 appId / appSecret 填入本页。</li>
        </ol>
      </div>

      <div class="card">
        <van-skeleton v-if="loading" title :row="4" />
        <van-empty v-else-if="feishuApps.length === 0" description="暂无飞书应用，点击下方添加" />
        <div v-else class="app-list">
          <div v-for="app in feishuApps" :key="app.id" class="app-item">
            <div class="app-head">
              <div class="app-name">{{ app.name }}</div>
              <van-tag :type="app.status === 'active' ? 'success' : 'danger'" size="medium">
                {{ app.status === 'active' ? '已启用' : '已停用' }}
              </van-tag>
            </div>
            <div class="app-meta mono">{{ app.appId }}</div>
            <div class="app-row">
              <span class="label">长连接</span>
              <van-tag :type="connTagType(app)" size="medium">{{ connText(app) }}</van-tag>
              <van-button size="mini" plain type="primary" style="margin-left: 8px" @click="handleFeishuReconnect(app)">重连</van-button>
            </div>
            <div v-if="app.lastConnectedAt" class="app-row">
              <span class="label">最近连接</span>
              <span class="value">{{ formatTime(app.lastConnectedAt) }}</span>
            </div>
            <div v-if="app.lastError" class="app-row">
              <span class="label">异常</span>
              <span class="value err">{{ app.lastError }}</span>
            </div>
            <div class="app-ops">
              <van-button size="mini" plain type="primary" @click="openFeishuEdit(app)">更换凭证</van-button>
              <van-button size="mini" plain type="danger" @click="handleFeishuDelete(app)">删除</van-button>
            </div>
          </div>
        </div>
        <van-button block type="primary" size="small" plain @click="openFeishuAdd" style="margin-top: 10px">
          ＋ 添加飞书应用
        </van-button>
      </div>
    </template>

    <!-- 企微机器人弹窗 -->
    <van-popup teleport="body" v-model:show="wecomVisible" round position="bottom" :style="{ padding: '16px 16px 24px', maxHeight: '85%' }">
      <div class="popup-title">{{ wecomForm.id ? '更换 Secret' : '添加企微机器人' }}</div>
      <van-field v-if="!wecomForm.id" v-model="wecomForm.botId" label="BotID" placeholder="企微机器人详情页的 Bot ID" />
      <van-field v-model="wecomForm.label" label="机器人名称" placeholder="例如：门店助手" />
      <van-field
        v-model="wecomForm.botSecret"
        label="Secret"
        type="password"
        :placeholder="wecomForm.id ? '留空则不修改' : '企微机器人详情页的 Secret'"
      />
      <div class="form-hint">Secret 仅用于建立长连接，页面与接口均回显为掩码。</div>
      <div class="popup-actions">
        <van-button block type="primary" :loading="saving" @click="handleWecomSave">保存</van-button>
      </div>
    </van-popup>

    <!-- 飞书应用弹窗 -->
    <van-popup teleport="body" v-model:show="feishuVisible" round position="bottom" :style="{ padding: '16px 16px 24px', maxHeight: '85%' }">
      <div class="popup-title">{{ feishuForm.id ? '更换凭证' : '添加飞书应用' }}</div>
      <van-field v-model="feishuForm.name" label="应用名称" placeholder="例如：AI 助手" />
      <van-field v-if="!feishuForm.id" v-model="feishuForm.appId" label="App ID" placeholder="cli_xxxxxxxx" />
      <van-field
        v-model="feishuForm.appSecret"
        label="App Secret"
        type="password"
        :placeholder="feishuForm.id ? '留空则不修改' : '飞书应用的 App Secret'"
      />
      <van-cell title="启用状态" center>
        <template #right-icon>
          <van-switch v-model="feishuForm.statusActive" size="20" />
        </template>
      </van-cell>
      <div class="popup-actions">
        <van-button block type="primary" :loading="saving" @click="handleFeishuSave">保存</van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { showConfirmDialog, showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { addBot, deleteBot, listBots, updateBot, type AibotBotInfo } from '../services/aibot'
import {
  createFeishuApp,
  deleteFeishuApp,
  getFeishuApps,
  reconnectFeishuApp,
  updateFeishuApp,
  type FeishuAppRow,
} from '../services/admin'

const platform = ref<'wecom' | 'feishu'>('wecom')
const loading = ref(false)
const saving = ref(false)

const platformHint = computed(() =>
  platform.value === 'wecom'
    ? '企微机器人用于企微私聊互动与门店群通知（需长连接凭证）。'
    : '飞书机器人用于飞书私聊互动，支持跨组织客户与飞书个人版用户直接单聊。',
)

// ---- 企微 ----
const wecomBots = ref<AibotBotInfo[]>([])
const wecomVisible = ref(false)
const wecomForm = reactive({ id: '', botId: '', label: '', botSecret: '' })

// ---- 飞书 ----
const feishuApps = ref<FeishuAppRow[]>([])
const feishuVisible = ref(false)
const feishuForm = reactive({ id: '', name: '', appId: '', appSecret: '', statusActive: true })

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    const [bots, appsRes] = await Promise.all([listBots(), getFeishuApps()])
    wecomBots.value = (bots || []).filter((b) => b.platform !== 'feishu')
    feishuApps.value = appsRes?.apps || []
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

// ---- 企微操作 ----
function openWecomAdd() {
  Object.assign(wecomForm, { id: '', botId: '', label: '', botSecret: '' })
  wecomVisible.value = true
}

function openWecomEdit(bot: AibotBotInfo) {
  Object.assign(wecomForm, { id: bot.id, botId: '', label: bot.label || '', botSecret: '' })
  wecomVisible.value = true
}

async function handleWecomSave() {
  if (!wecomForm.id && !wecomForm.botId.trim()) return showToast('请填写 BotID')
  if (!wecomForm.id && !wecomForm.botSecret.trim()) return showToast('请填写 Secret')
  saving.value = true
  try {
    if (wecomForm.id) {
      const payload: { botSecret?: string; label?: string } = { label: wecomForm.label.trim() }
      if (wecomForm.botSecret.trim()) payload.botSecret = wecomForm.botSecret.trim()
      await updateBot(wecomForm.id, payload)
      showToast('已更新，长连接重连中')
    } else {
      await addBot({
        botId: wecomForm.botId.trim(),
        botSecret: wecomForm.botSecret.trim(),
        label: wecomForm.label.trim(),
      })
      showToast('已添加，长连接拉起中')
    }
    wecomVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleWecomDelete(bot: AibotBotInfo) {
  try {
    await showConfirmDialog({ title: '删除企微机器人', message: '删除后依赖它的私聊互动与群通知将失效，确定删除？' })
  } catch {
    return
  }
  try {
    await deleteBot(bot.id)
    showToast('已删除')
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '删除失败')
  }
}

// ---- 飞书操作 ----
function openFeishuAdd() {
  Object.assign(feishuForm, { id: '', name: '', appId: '', appSecret: '', statusActive: true })
  feishuVisible.value = true
}

function openFeishuEdit(app: FeishuAppRow) {
  Object.assign(feishuForm, {
    id: app.id,
    name: app.name,
    appId: app.appId,
    appSecret: '',
    statusActive: app.status === 'active',
  })
  feishuVisible.value = true
}

async function handleFeishuSave() {
  if (!feishuForm.name.trim()) return showToast('请填写应用名称')
  if (!feishuForm.id && !feishuForm.appId.trim()) return showToast('请填写 App ID')
  if (!feishuForm.id && !feishuForm.appSecret.trim()) return showToast('请填写 App Secret')
  saving.value = true
  try {
    if (feishuForm.id) {
      const payload: { name: string; status: 'active' | 'invalid'; appSecret?: string } = {
        name: feishuForm.name.trim(),
        status: feishuForm.statusActive ? 'active' : 'invalid',
      }
      if (feishuForm.appSecret.trim()) payload.appSecret = feishuForm.appSecret.trim()
      await updateFeishuApp(feishuForm.id, payload)
      showToast('已更新，长连接已自动重连')
    } else {
      await createFeishuApp({
        name: feishuForm.name.trim(),
        appId: feishuForm.appId.trim(),
        appSecret: feishuForm.appSecret.trim(),
      })
      showToast('已添加，长连接拉起中')
    }
    feishuVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleFeishuReconnect(app: FeishuAppRow) {
  try {
    const res = await reconnectFeishuApp(app.id)
    showToast(res?.ok ? '长连接已重建' : res?.error || '重连失败，请检查凭证')
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '重连失败')
  }
}

async function handleFeishuDelete(app: FeishuAppRow) {
  try {
    await showConfirmDialog({ title: '删除飞书应用', message: '删除后用户将无法通过该机器人私聊互动，确定删除？' })
  } catch {
    return
  }
  try {
    await deleteFeishuApp(app.id)
    showToast('已删除')
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '删除失败')
  }
}

function connText(app: FeishuAppRow) {
  if (app.status !== 'active') return '已停用'
  if (app.connectionStatus === 'connected') return '已连接'
  if (app.connectionStatus === 'connecting') return '连接中'
  return '未连接'
}

function connTagType(app: FeishuAppRow) {
  if (app.status !== 'active') return 'danger'
  if (app.connectionStatus === 'connected') return 'success'
  if (app.connectionStatus === 'connecting') return 'primary'
  return 'warning'
}

function formatTime(value?: string) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

onMounted(load)
</script>

<style scoped>
.head-card .title {
  font-size: 17px;
  font-weight: 600;
}
.head-card .sub {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: #8a8a8a;
}
.platform-switch {
  display: flex;
  gap: 24px;
}
.platform-hint {
  margin-top: 8px;
  font-size: 12px;
  color: #8a8a8a;
}
.guide-card {
  background: #f6faff;
  border: 1px solid #d6e8ff;
}
.guide-title {
  font-size: 13px;
  font-weight: 600;
  color: #1a6fd4;
}
.guide-steps {
  margin: 8px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.8;
  color: #555;
}
.app-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.app-item {
  padding: 12px;
  border: 1px solid #eee;
  border-radius: 10px;
  background: #fafafa;
}
.app-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.app-name {
  font-size: 14px;
  font-weight: 600;
}
.app-meta {
  margin-top: 6px;
  font-size: 12px;
  color: #8a8a8a;
}
.app-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  font-size: 12px;
}
.app-row .label {
  color: #8a8a8a;
  min-width: 52px;
}
.app-row .value.err {
  color: #d43030;
  word-break: break-all;
}
.app-ops {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.form-hint {
  margin: 8px 0 0;
  font-size: 12px;
  color: #8a8a8a;
}
.popup-title {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 12px;
}
.popup-actions {
  margin-top: 16px;
}
</style>
