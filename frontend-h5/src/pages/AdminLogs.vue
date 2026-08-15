<template>
  <div class="page">
    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div class="title">服务日志</div>
        <van-button size="small" type="primary" :loading="loading" @click="load">刷新</van-button>
      </div>
      <div class="toolbar-row">
        <select v-model="service" class="plain-select">
          <option value="backend">backend</option>
          <option value="h5">h5</option>
          <option value="admin">admin</option>
        </select>
        <select v-model="stream" class="plain-select">
          <option value="err">错误日志</option>
          <option value="out">输出日志</option>
          <option value="both">全部</option>
        </select>
        <van-field v-model="linesInput" type="digit" label="行数" label-width="40" />
      </div>
      <div class="log-meta">当前服务：{{ service }} · 模式：{{ stream }} · 时间：{{ serviceLogs.timestamp || '-' }}</div>
      <pre class="log-box" v-if="stream !== 'out'">{{ errText }}</pre>
      <pre class="log-box" v-if="stream !== 'err'">{{ outText }}</pre>
    </div>

    <div class="card">
      <div class="title-row">
        <div class="title">操作日志</div>
        <div class="sub-text">第 {{ page }} / {{ totalPages }} 页</div>
      </div>
      <div class="toolbar-row">
        <van-field v-model="action" label="操作" label-width="40" placeholder="如 monitor.add" />
        <select v-model="result" class="plain-select">
          <option value="">全部结果</option>
          <option value="success">success</option>
          <option value="fail">fail</option>
        </select>
        <van-button size="small" type="primary" @click="search">查询</van-button>
      </div>

      <van-skeleton v-if="loading && logs.length === 0" title :row="4" />
      <van-empty v-else-if="!loading && logs.length === 0" description="暂无操作日志" />
      <div v-else class="log-list">
        <div v-for="item in logs" :key="item._id" class="log-row">
          <div class="log-main">
            <div class="log-name">{{ item.action }}</div>
            <div class="log-sub">{{ item.result || '-' }} · {{ item.target || '-' }}</div>
            <div class="log-sub">{{ formatDetail(item.detail) }}</div>
            <div class="log-sub" v-if="item.message">{{ item.message }}</div>
          </div>
          <div class="log-side">{{ formatTime(item.createdAt) }}</div>
        </div>
      </div>

      <div class="pager-row">
        <van-button size="small" :disabled="page <= 1 || loading" @click="prevPage">上一页</van-button>
        <van-button size="small" :disabled="page >= totalPages || loading" @click="nextPage">下一页</van-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { getAdminLogs, getServiceLogs } from '../services/admin'

const loading = ref(false)
const service = ref('backend')
const stream = ref('err')
const linesInput = ref('120')
const serviceLogs = ref<any>({})
const logs = ref<any[]>([])
const page = ref(1)
const limit = ref(10)
const total = ref(0)
const action = ref('')
const result = ref('')

const totalPages = computed(() => Math.max(1, Math.ceil((total.value || 0) / (limit.value || 10))))
const errText = computed(() => (serviceLogs.value?.errLines || []).join('\n') || '暂无错误日志')
const outText = computed(() => (serviceLogs.value?.outLines || []).join('\n') || '暂无输出日志')

function formatTime(value: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function formatDetail(value: unknown) {
  if (!value || (typeof value === 'object' && !Object.keys(value as Record<string, unknown>).length)) return '-'
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

async function loadServiceData() {
  serviceLogs.value = await getServiceLogs({
    service: service.value,
    stream: stream.value,
    lines: Number(linesInput.value || 120),
  })
}

async function loadLogs() {
  const res = await getAdminLogs({
    page: page.value,
    limit: limit.value,
    action: action.value || undefined,
    result: result.value || undefined,
  })
  logs.value = res.logs || []
  total.value = Number(res.total || 0)
}

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    await Promise.all([loadServiceData(), loadLogs()])
  } catch (error: any) {
    showToast(error.message || '加载失败')
  } finally {
    loading.value = false
  }
}

async function search() {
  page.value = 1
  await load()
}

async function prevPage() {
  if (page.value <= 1) return
  page.value -= 1
  await load()
}

async function nextPage() {
  if (page.value >= totalPages.value) return
  page.value += 1
  await load()
}

onMounted(load)
</script>

<style scoped>
.toolbar-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.plain-select { min-width: 120px; border: 1px solid #ddd; border-radius: 8px; padding: 8px; background: #fff; }
.log-meta, .sub-text { margin-top: 8px; font-size: 12px; color: #888; }
.log-box { margin-top: 10px; max-height: 220px; overflow: auto; padding: 12px; border-radius: 10px; background: #111827; color: #e5e7eb; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.log-list { display: flex; flex-direction: column; gap: 10px; }
.log-row { border-bottom: 1px solid #f2f3f5; padding-bottom: 10px; display: flex; justify-content: space-between; gap: 10px; }
.log-main { min-width: 0; flex: 1; }
.log-name { font-size: 13px; font-weight: 700; color: #222; }
.log-sub { margin-top: 4px; font-size: 12px; color: #666; word-break: break-word; }
.log-side { font-size: 12px; color: #888; white-space: nowrap; }
.pager-row { margin-top: 12px; display: flex; justify-content: space-between; }
</style>
