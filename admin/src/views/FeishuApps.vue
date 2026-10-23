<template>
  <div class="feishu-apps-container">
    <div class="page-header">
      <div>
        <h2 class="page-title">飞书机器人</h2>
        <p class="page-desc">
          托管飞书「企业自建应用 + 对外共享」机器人凭证。配置后系统自动与飞书建立长连接，
          用户在 App 配对口令即可在飞书私聊查数据、收告警；跨组织客户与飞书个人版用户均可直接单聊，无需任何安装。
        </p>
      </div>
      <el-button type="primary" :icon="Plus" @click="openCreate">添加飞书应用</el-button>
    </div>

    <!-- 接入指引（无应用时显著展示） -->
    <el-alert
      v-if="apps.length === 0 && !loading"
      type="info"
      :closable="false"
      class="guide-alert"
      title="飞书应用接入四步（管理员操作一次，全量客户可用）"
    >
      <template #default>
        <ol class="guide-steps">
          <li>在 <a href="https://open.feishu.cn/app" target="_blank" rel="noopener">飞书开发者后台</a> 创建「企业自建应用」，开启<b>机器人</b>能力；</li>
          <li>申请权限 <code>im:message:send_as_bot</code>（发消息）与 <code>im:message.p2p_msg:readonly</code>（收单聊），事件订阅选择<b>长连接</b>模式并订阅 <code>im.message.receive_v1</code>；</li>
          <li>创建版本时开启<b>对外共享</b>能力（需个人实名或企业认证），勾选「允许外部用户与机器人单聊」并选择<b>免审核</b>；</li>
          <li>发布上线后，将 appId / appSecret 填入本页，系统即刻拉起长连接。</li>
        </ol>
      </template>
    </el-alert>

    <el-row :gutter="16" v-loading="loading">
      <el-col v-if="apps.length === 0 && !loading" :span="24">
        <el-empty description="暂无飞书应用，点击右上角添加" />
      </el-col>

      <el-col v-for="app in apps" :key="app.id" :xs="24" :sm="12" :lg="8" style="margin-bottom: 16px;">
        <el-card shadow="hover" class="app-card">
          <template #header>
            <div class="card-header">
              <span class="app-name">{{ app.name }}</span>
              <div class="card-actions">
                <el-button link type="primary" size="small" @click="openEdit(app)">编辑</el-button>
                <el-popconfirm title="删除后用户将无法通过该飞书机器人私聊互动，确定删除？" @confirm="handleDelete(app)">
                  <template #reference>
                    <el-button link type="danger" size="small">删除</el-button>
                  </template>
                </el-popconfirm>
              </div>
            </div>
          </template>

          <div class="card-body">
            <div class="meta-row">
              <span class="meta-label">App ID：</span>
              <span class="meta-value mono">{{ app.appId }}</span>
            </div>

            <div class="meta-row">
              <span class="meta-label">启用状态：</span>
              <el-tag :type="app.status === 'active' ? 'success' : 'danger'" size="small">
                {{ app.status === 'active' ? '已启用' : '已停用' }}
              </el-tag>
            </div>

            <div class="meta-row">
              <span class="meta-label">长连接：</span>
              <el-tag
                :type="app.connectionStatus === 'connected' ? 'success' : (app.connectionStatus === 'idle' && app.status !== 'active' ? 'info' : 'warning')"
                size="small"
              >
                {{ connectionText(app) }}
              </el-tag>
              <el-button link type="primary" size="small" style="margin-left: 8px" @click="handleReconnect(app)">重连</el-button>
            </div>

            <div class="meta-row" v-if="app.lastConnectedAt">
              <span class="meta-label">最近连接：</span>
              <span class="meta-value">{{ formatTime(app.lastConnectedAt) }}</span>
            </div>

            <div class="meta-row" v-if="app.lastError">
              <span class="meta-label">最近异常：</span>
              <span class="meta-value error-text">{{ app.lastError }}</span>
            </div>

            <div class="meta-row">
              <span class="meta-label">机器人入口：</span>
              <el-link type="primary" :href="app.applink" target="_blank" style="font-size: 12px">打开飞书单聊（Applink）</el-link>
            </div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- 新建/编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑飞书应用' : '添加飞书应用'"
      width="560px"
      destroy-on-close
    >
      <el-form :model="form" label-width="110px" label-position="left">
        <el-form-item label="应用名称" required>
          <el-input v-model="form.name" placeholder="如：HotelRadar 飞书助手（对外展示用）" />
        </el-form-item>

        <el-form-item label="App ID" required>
          <el-input v-model="form.appId" :disabled="!!editingId" placeholder="cli_ 开头，开发者后台「凭证与基础信息」页获取" />
        </el-form-item>

        <el-form-item :label="editingId ? '重置 Secret' : 'App Secret'" :required="!editingId">
          <el-input
            v-model="form.appSecret"
            type="password"
            show-password
            :placeholder="editingId ? '留空保持不变；更换凭证时填新 Secret' : '开发者后台「凭证与基础信息」页获取'"
          />
        </el-form-item>

        <el-form-item v-if="editingId" label="启用状态">
          <el-switch v-model="form.statusActive" active-text="启用" inactive-text="停用" />
          <div class="form-hint">停用会立即断开长连接，用户私聊将无响应；已配对身份保留。</div>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { Plus } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import {
  getFeishuApps,
  createFeishuApp,
  updateFeishuApp,
  deleteFeishuApp,
  reconnectFeishuApp,
} from '../api/admin'

const loading = ref(false)
const saving = ref(false)
const apps = ref([])

const dialogVisible = ref(false)
const editingId = ref(null)
const form = reactive({
  name: '',
  appId: '',
  appSecret: '',
  statusActive: true,
})

async function loadApps() {
  loading.value = true
  try {
    const res = await getFeishuApps()
    apps.value = res?.apps || []
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '加载失败')
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editingId.value = null
  Object.assign(form, { name: '', appId: '', appSecret: '', statusActive: true })
  dialogVisible.value = true
}

function openEdit(app) {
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
  if (!form.name.trim()) return ElMessage.warning('请填写应用名称')
  if (!editingId.value && !form.appId.trim()) return ElMessage.warning('请填写 App ID')
  if (!editingId.value && !form.appSecret.trim()) return ElMessage.warning('请填写 App Secret')

  saving.value = true
  try {
    if (editingId.value) {
      const payload = { name: form.name.trim(), status: form.statusActive ? 'active' : 'invalid' }
      if (form.appSecret.trim()) payload.appSecret = form.appSecret.trim()
      await updateFeishuApp(editingId.value, payload)
      ElMessage.success('已更新，长连接已自动重连')
    } else {
      await createFeishuApp({
        name: form.name.trim(),
        appId: form.appId.trim(),
        appSecret: form.appSecret.trim(),
      })
      ElMessage.success('已添加，长连接拉起中')
    }
    dialogVisible.value = false
    await loadApps()
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleReconnect(app) {
  try {
    const res = await reconnectFeishuApp(app.id)
    if (res?.ok) ElMessage.success('长连接已重建')
    else ElMessage.error(res?.error || '重连失败，请检查凭证')
    await loadApps()
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '重连失败')
  }
}

async function handleDelete(app) {
  try {
    await deleteFeishuApp(app.id)
    ElMessage.success('已删除')
    await loadApps()
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '删除失败')
  }
}

function connectionText(app) {
  if (app.status !== 'active') return '已停用'
  switch (app.connectionStatus) {
    case 'connected': return '已连接'
    case 'connecting': return '连接中…'
    case 'reconnecting': return '断线重连中'
    case 'error': return '连接异常'
    default: return '未连接'
  }
}

function formatTime(t) {
  if (!t) return '—'
  const d = new Date(t)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

onMounted(loadApps)
</script>

<style scoped>
.feishu-apps-container {
  padding: 20px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
  gap: 16px;
}

.page-title {
  margin: 0 0 6px;
  font-size: 20px;
}

.page-desc {
  margin: 0;
  color: #909399;
  font-size: 13px;
  max-width: 720px;
  line-height: 1.6;
}

.guide-alert {
  margin-bottom: 16px;
}

.guide-steps {
  margin: 0;
  padding-left: 18px;
  line-height: 1.9;
  font-size: 13px;
}

.guide-steps code {
  background: #f4f4f5;
  padding: 1px 6px;
  border-radius: 3px;
  color: #c7254e;
  font-size: 12px;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.app-name {
  font-weight: 600;
}

.card-body .meta-row {
  display: flex;
  align-items: baseline;
  margin-bottom: 8px;
  font-size: 13px;
}

.meta-label {
  color: #909399;
  flex-shrink: 0;
  margin-right: 6px;
}

.meta-value.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  word-break: break-all;
}

.error-text {
  color: #f56c6c;
}

.form-hint {
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
  margin-top: 4px;
}
</style>
