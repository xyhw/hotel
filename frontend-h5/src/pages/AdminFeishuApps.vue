<template>
  <div class="page">
    <!-- 顶部说明卡 -->
    <div class="card" style="margin-bottom: 12px;">
      <div class="title">飞书机器人管理</div>
      <div class="sub">
        托管飞书「企业自建应用 + 对外共享」机器人凭证。配置后系统自动建立长连接，
        用户在 App 配对口令即可在飞书私聊查数据、收告警；跨组织客户与飞书个人版用户均可直接单聊，无需安装。
      </div>
    </div>

    <!-- 接入指引（无应用时展示） -->
    <div v-if="apps.length === 0 && !loading" class="card guide-card">
      <div class="guide-title">🪽 飞书应用接入四步（管理员操作一次，全量客户可用）</div>
      <ol class="guide-steps">
        <li>在 <a href="https://open.feishu.cn/app" target="_blank" rel="noopener">飞书开发者后台</a> 创建「企业自建应用」，开启<b>机器人</b>能力；</li>
        <li>申请权限 <code>im:message:send_as_bot</code> 与 <code>im:message.p2p_msg:readonly</code>，事件订阅选<b>长连接</b>并订阅 <code>im.message.receive_v1</code>；</li>
        <li>创建版本时开启<b>对外共享</b>（个人实名认证即可），勾选「允许外部用户与机器人单聊」并选<b>免审核</b>；</li>
        <li>发布上线后，把 appId / appSecret 填入本页。</li>
      </ol>
    </div>

    <!-- 应用列表 -->
    <div class="card">
      <van-skeleton v-if="loading" title :row="4" />
      <van-empty v-else-if="apps.length === 0" description="暂无飞书应用，点击下方添加" />

      <div v-else class="app-list">
        <div v-for="app in apps" :key="app.id" class="app-item">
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
            <van-button size="mini" plain type="primary" style="margin-left: 8px" @click="handleReconnect(app)">重连</van-button>
          </div>

          <div v-if="app.lastConnectedAt" class="app-row">
            <span class="label">最近连接</span>
            <span class="value">{{ formatTime(app.lastConnectedAt) }}</span>
          </div>

          <div v-if="app.lastError" class="app-row">
            <span class="label">最近异常</span>
            <span class="value err">{{ app.lastError }}</span>
          </div>

          <div class="app-row">
            <span class="label">机器人入口</span>
            <a class="applink" :href="app.applink" target="_blank" rel="noopener">打开飞书单聊 ↗</a>
          </div>

          <div class="app-ops">
            <van-button size="small" plain type="primary" @click="openEdit(app)">编辑</van-button>
            <van-button size="small" plain type="danger" @click="handleDelete(app)">删除</van-button>
          </div>
        </div>
      </div>

      <van-button v-if="apps.length" block type="primary" size="small" plain style="margin-top: 8px" @click="openCreate">
        ＋ 添加飞书应用
      </van-button>
    </div>

    <!-- 添加/编辑弹层 -->
    <van-popup v-model:show="dialogVisible" position="bottom" round :style="{ maxHeight: '80%' }">
      <div class="popup-body">
        <div class="popup-title">{{ editingId ? '编辑飞书应用' : '添加飞书应用' }}</div>

        <van-field v-model="form.name" label="名称" placeholder="如：HotelRadar 飞书助手" />
        <van-field v-model="form.appId" label="App ID" placeholder="cli_ 开头" :disabled="!!editingId" />
        <van-field
          v-model="form.appSecret"
          label="Secret"
          type="password"
          :placeholder="editingId ? '留空保持不变' : '开发者后台「凭证与基础信息」页获取'"
        />

        <div v-if="editingId" class="switch-row">
          <span>启用状态</span>
          <van-switch :model-value="form.statusActive" @update:model-value="form.statusActive = $event" size="20px" />
        </div>
        <div v-if="editingId" class="switch-hint">停用会立即断开长连接；已配对身份保留。</div>

        <div class="popup-actions">
          <van-button block plain @click="dialogVisible = false">取消</van-button>
          <van-button block type="primary" :loading="saving" @click="handleSave">保存</van-button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { showConfirmDialog, showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import {
  createFeishuApp,
  deleteFeishuApp,
  getFeishuApps,
  reconnectFeishuApp,
  updateFeishuApp,
  type FeishuAppRow,
} from '../services/admin'

const loading = ref(false)
const saving = ref(false)
const apps = ref<FeishuAppRow[]>([])

const dialogVisible = ref(false)
const editingId = ref('')
const form = reactive({
  name: '',
  appId: '',
  appSecret: '',
  statusActive: true,
})

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    const res = await getFeishuApps()
    apps.value = res?.apps || []
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editingId.value = ''
  Object.assign(form, { name: '', appId: '', appSecret: '', statusActive: true })
  dialogVisible.value = true
}

function openEdit(app: FeishuAppRow) {
  editingId.value = app.id
  Object.assign(form, {
    name: app.name,
    appId: app.appId,
    appSecret: '',
    statusActive: app.status === 'active',
  })
  dialogVisible.value = true
}

async function handleSave() {
  if (!form.name.trim()) return showToast('请填写应用名称')
  if (!editingId.value && !form.appId.trim()) return showToast('请填写 App ID')
  if (!editingId.value && !form.appSecret.trim()) return showToast('请填写 App Secret')

  saving.value = true
  try {
    if (editingId.value) {
      const payload: { name: string; status: 'active' | 'invalid'; appSecret?: string } = {
        name: form.name.trim(),
        status: form.statusActive ? 'active' : 'invalid',
      }
      if (form.appSecret.trim()) payload.appSecret = form.appSecret.trim()
      await updateFeishuApp(editingId.value, payload)
      showToast('已更新，长连接已自动重连')
    } else {
      await createFeishuApp({
        name: form.name.trim(),
        appId: form.appId.trim(),
        appSecret: form.appSecret.trim(),
      })
      showToast('已添加，长连接拉起中')
    }
    dialogVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleReconnect(app: FeishuAppRow) {
  try {
    const res = await reconnectFeishuApp(app.id)
    if (res?.ok) showToast('长连接已重建')
    else showToast(res?.error || '重连失败，请检查凭证')
    await load()
  } catch (e: any) {
    showToast(e?.response?.data?.error || e.message || '重连失败')
  }
}

async function handleDelete(app: FeishuAppRow) {
  try {
    await showConfirmDialog({
      title: '删除飞书应用',
      message: '删除后用户将无法通过该机器人私聊互动，确定删除？',
    })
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
  switch (app.connectionStatus) {
    case 'connected': return '已连接'
    case 'connecting': return '连接中…'
    case 'reconnecting': return '断线重连中'
    case 'error': return '连接异常'
    default: return '未连接'
  }
}

function connTagType(app: FeishuAppRow) {
  if (app.status !== 'active') return 'danger' as const
  switch (app.connectionStatus) {
    case 'connected': return 'success' as const
    case 'connecting':
    case 'reconnecting': return 'warning' as const
    case 'error': return 'danger' as const
    default: return 'default' as const
  }
}

function formatTime(t: string | null) {
  if (!t) return '—'
  const d = new Date(t)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

onMounted(load)
</script>

<style scoped>
.card { padding: 14px; }
.title { font-size: 16px; font-weight: 600; margin-bottom: 6px; }
.sub { font-size: 12px; color: #8c919d; line-height: 1.7; }

.guide-card { margin-bottom: 12px; }
.guide-title { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
.guide-steps { margin: 0; padding-left: 18px; font-size: 12px; color: #5a6072; line-height: 2; }
.guide-steps code { background: #f2f3f5; padding: 0 4px; border-radius: 3px; color: #c7254e; font-size: 11px; }

.app-item { padding: 10px 0; border-bottom: 1px solid #f0f1f4; }
.app-item:last-of-type { border-bottom: none; }
.app-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
.app-name { font-size: 14px; font-weight: 600; }
.app-meta { font-size: 11px; color: #8c919d; font-family: ui-monospace, Menlo, monospace; word-break: break-all; margin-bottom: 6px; }
.app-row { display: flex; align-items: center; gap: 6px; font-size: 12px; margin-bottom: 5px; }
.app-row .label { color: #8c919d; flex-shrink: 0; width: 58px; }
.app-row .value { color: #333; }
.app-row .value.err { color: #ee0a24; word-break: break-all; }
.applink { font-size: 12px; color: #1989fa; }
.app-ops { display: flex; gap: 8px; margin-top: 6px; }

.popup-body { padding: 18px 16px 24px; }
.popup-title { font-size: 16px; font-weight: 600; text-align: center; margin-bottom: 14px; }
.popup-actions { display: flex; gap: 10px; margin-top: 16px; }
.switch-row { display: flex; justify-content: space-between; align-items: center; padding: 12px 2px; font-size: 14px; }
.switch-hint { font-size: 11px; color: #8c919d; padding: 0 2px 4px; }
</style>
