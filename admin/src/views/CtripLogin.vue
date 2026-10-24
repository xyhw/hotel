<template>
  <div class="ctrip-login-container">
    <div class="page-header">
      <div>
        <h2 class="page-title">携程登录</h2>
        <p class="page-desc">绑定携程登录态以解锁价格采集。点击「开始登录」后二维码将经企微智能机器人私聊送达，用手机扫码完成授权（约 7 分钟内有效）。</p>
      </div>
    </div>

    <!-- 登录态状态卡片 -->
    <el-card class="status-card" shadow="never" v-loading="loading">
      <template #header>
        <div class="card-header">
          <span class="card-title">登录态状态</span>
          <el-button v-if="running" link type="warning" :icon="Loading" disabled>任务进行中…</el-button>
        </div>
      </template>
      <div class="status-rows">
        <div class="meta-row">
          <span class="meta-label">本地登录凭证：</span>
          <el-tag v-if="profileExists" type="success" size="small">已存在</el-tag>
          <el-tag v-else type="info" size="small">未登录</el-tag>
          <span class="meta-hint">凭证保存在本机 CloakBrowser 持久化目录，仅用于查询价格</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">当前任务：</span>
          <el-tag :type="statusTagType" size="small">{{ statusText }}</el-tag>
          <span v-if="task.reason" class="meta-hint">{{ task.reason }}</span>
        </div>
        <div v-if="task.startedAt || task.finishedAt" class="meta-row">
          <span class="meta-label">最近任务：</span>
          <span class="meta-value">{{ taskRange }}</span>
          <span v-if="task.durationMs" class="meta-hint">耗时 {{ (task.durationMs / 1000).toFixed(1) }}s</span>
        </div>
        <div class="probe-row">
          <el-button :loading="probing" @click="handleProbe">检测登录态是否有效</el-button>
          <span v-if="probeResult" class="probe-result">{{ probeResult }}</span>
        </div>
      </div>
      <!-- T4 per-user 会话列表：谁绑定过、什么状态、上次登录时间 -->
      <div v-if="sessions.length" class="session-section">
        <div class="session-title">用户登录态（per-user）</div>
        <el-table :data="sessions" size="small" style="width: 100%; margin-top: 8px;">
          <el-table-column prop="username" label="用户" min-width="140" show-overflow-tooltip />
          <el-table-column label="状态" width="110">
            <template #default="{ row }">
              <el-tag :type="({ active: 'success', rebinding: 'warning', expired: 'danger' })[row.status] || 'info'" size="small">
                {{ ({ active: '有效', rebinding: '重绑中', expired: '已失效' })[row.status] || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="上次登录" min-width="150">
            <template #default="{ row }">
              <span class="meta-hint">{{ row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString('zh-CN', { hour12: false }) : '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="最近采集校验" min-width="170">
            <template #default="{ row }">
              <span class="meta-hint">
                {{ verifiedText(row.lastVerifiedResult) }}{{ row.lastVerifiedAt ? ` · ${new Date(row.lastVerifiedAt).toLocaleString('zh-CN', { hour12: false })}` : '' }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="上次失效通知" min-width="150">
            <template #default="{ row }">
              <span class="meta-hint">{{ row.lastNotifyAt ? new Date(row.lastNotifyAt).toLocaleString('zh-CN', { hour12: false }) : '—' }}</span>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </el-card>

    <!-- 发起登录卡片 -->
    <el-card class="login-card" shadow="never" style="margin-top: 16px;">
      <template #header>
        <div class="card-header">
          <span class="card-title">发起登录（智能机器人私聊扫码）</span>
        </div>
      </template>
      <el-form label-width="110px" label-position="left">
        <el-form-item label="推送目标">
          <el-select v-model="pushTarget" placeholder="选择二维码私聊送达的用户" style="width: 320px;" :disabled="running">
            <el-option label="系统已配置的推送目标" value="__system__" />
            <el-option
              v-for="t in pushTargets"
              :key="t.identityId"
              :label="`${t.username}（${t.wecomUserid}${t.botIdMasked ? ' · ' + t.botIdMasked : ''}）`"
              :value="t.userId"
            />
          </el-select>
          <span v-if="!pushConfigured" class="meta-hint">系统暂无可用私聊目标：需目标用户先私聊机器人完成身份绑定</span>
        </el-form-item>
        <el-form-item label="送达方式">
          <span class="meta-hint">二维码经企微智能机器人以「私聊消息」直接发送给目标用户，不会发到任何群；二维码 7 分钟内有效。</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="running" :disabled="running || !canStart" @click="handleStart">
            {{ running ? '登录流程进行中…' : '开始登录' }}
          </el-button>
          <span v-if="!canStart && !running" class="meta-hint">需先有可用的私聊推送目标（系统已配置或任选一个已绑定用户）</span>
        </el-form-item>
      </el-form>
    </el-card>

    <!-- 任务日志卡片 -->
    <el-card class="log-card" shadow="never" style="margin-top: 16px;">
      <template #header>
        <div class="card-header">
          <span class="card-title">任务日志</span>
          <el-button v-if="events.length" link type="primary" size="small" @click="events = []">清空</el-button>
        </div>
      </template>
      <el-empty v-if="events.length === 0" description="暂无登录任务记录" :image-size="60" />
      <el-timeline v-else>
        <el-timeline-item
          v-for="(e, i) in events"
          :key="i"
          :type="e.type"
          :timestamp="e.time"
        >
          {{ e.text }}
        </el-timeline-item>
      </el-timeline>
    </el-card>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { ElMessage } from 'element-plus'
import { Loading } from '@element-plus/icons-vue'
import { getCtripLoginOptions, startCtripLogin, getCtripLoginStatus, probeCtripLogin } from '../api/ctrip'

const loading = ref(false)
const probing = ref(false)
const probeResult = ref('')

const profileExists = ref(false)
const pushConfigured = ref(false)
const pushTargets = ref([])
const sessions = ref([])
const task = ref({ state: 'idle', startedAt: null, finishedAt: null, reason: '', durationMs: 0 })

const pushTarget = ref('__system__')
const events = ref([])

let pollTimer = null

const running = computed(() => task.value.state === 'running')
const statusText = computed(() => ({ idle: '空闲', running: '进行中', ok: '成功', failed: '失败' })[task.value.state] || task.value.state)
const statusTagType = computed(() => ({ idle: 'info', running: 'warning', ok: 'success', failed: 'danger' })[task.value.state] || 'info')
const canStart = computed(() => pushConfigured.value || pushTargets.value.length > 0)
const taskRange = computed(() => {
  const fmt = (ts) => (ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false }) : '')
  const s = fmt(task.value.startedAt)
  const f = fmt(task.value.finishedAt)
  return f ? `${s} → ${f}` : (s || '—')
})

function pushEvent(text, type = 'primary') {
  const time = new Date().toLocaleString('zh-CN', { hour12: false })
  events.value.unshift({ text, type, time })
  if (events.value.length > 20) events.value.pop()
}

function taskChanged(t) {
  const prev = task.value
  if (prev.state !== t.state) {
    const label = { idle: '重置为空闲', running: '任务开始：登录流程已启动，等待扫码', ok: '任务成功：登录态已落盘', failed: '任务失败' }[t.state]
    if (label) pushEvent(`任务状态 → ${label}${t.reason ? `（${t.reason}）` : ''}`, { idle: 'info', running: 'warning', ok: 'success', failed: 'danger' }[t.state])
  }
}

async function refreshStatus() {
  try {
    const data = await getCtripLoginStatus()
    profileExists.value = data.profileExists
    sessions.value = data.sessions || []
    taskChanged(data.task)
    task.value = data.task
  } catch (e) {
    // 轮询失败静默，保留上一次状态
  }
}

function startPolling() {
  stopPolling()
  pollTimer = setInterval(refreshStatus, 5000)
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

async function loadOptions() {
  loading.value = true
  try {
    const data = await getCtripLoginOptions()
    profileExists.value = data.profileExists
    pushConfigured.value = data.pushConfigured
    pushTargets.value = data.pushTargets || []
    taskChanged(data.task)
    task.value = data.task
    // 默认选中：已存配置目标命中则选它，否则用 __system__（后端已存/发起人自身）
    const stored = data.storedPushUserId
    const matched = stored && pushTargets.value.some((t) => t.userId === stored)
    pushTarget.value = matched ? stored : '__system__'
  } catch (e) {
    ElMessage.error(`加载配置失败：${e.message}`)
  } finally {
    loading.value = false
  }
}

async function handleStart() {
  if (running.value) return
  const body = {}
  if (pushTarget.value !== '__system__' && pushTarget.value) {
    body.pushUserId = pushTarget.value
  }
  try {
    const data = await startCtripLogin(body)
    task.value = data.task
    pushEvent('已请求发起登录，等待私聊推送二维码…', 'warning')
    ElMessage.success('登录流程已启动，请留意企微智能机器人私聊里的二维码')
    startPolling()
  } catch (e) {
    ElMessage.error(e.message)
    await refreshStatus()
  }
}

// P1-e：真实校验结果文案（采集实际探得，替代乐观 active）
const VERIFY_RESULT_TEXT = { ok: '采集验证正常', login_wall: '采集探出登录墙', no_session: '未绑定（采集无会话）' }
function verifiedText(result) {
  return VERIFY_RESULT_TEXT[result] || '未验证'
}

async function handleProbe() {
  if (probing.value || running.value) return
  probing.value = true
  probeResult.value = ''
  pushEvent('开始探测登录态…', 'info')
  try {
    const data = await probeCtripLogin()
    const okText = data.ok ? '有效（可采集价格）' : '已失效'
    const verified = data.lastVerifiedAt
      ? `（最近采集校验：${verifiedText(data.lastVerifiedResult)} · ${new Date(data.lastVerifiedAt).toLocaleString('zh-CN', { hour12: false })}）`
      : ''
    probeResult.value = `检测结果：${okText}${data.reason ? ` — ${data.reason}` : ''}${verified}`
    pushEvent(`探测完成：${okText}`, data.ok ? 'success' : 'danger')
  } catch (e) {
    ElMessage.error(`探测失败：${e.message}`)
    probeResult.value = `检测失败：${e.message}`
    pushEvent(`探测失败：${e.message}`, 'danger')
  } finally {
    probing.value = false
  }
}

onMounted(() => {
  loadOptions()
  startPolling()
})

onBeforeUnmount(() => {
  stopPolling()
})
</script>

<style scoped>
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}
.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
.page-desc {
  margin: 6px 0 0;
  color: #909399;
  font-size: 13px;
  max-width: 680px;
}
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.card-title {
  font-weight: 600;
}
.status-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}
.meta-label {
  color: #606266;
  width: 110px;
  text-align: right;
  flex-shrink: 0;
}
.meta-value {
  color: #303133;
}
.meta-hint {
  color: #909399;
  font-size: 12px;
}
.probe-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
}
.probe-result {
  font-size: 13px;
  color: #606266;
}
.session-section {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed #ebeef5;
}
.session-title {
  font-weight: 600;
  font-size: 13px;
  color: #606266;
}
</style>