<template>
  <div class="page">
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">今日总任务</div>
        <div class="stat-value">{{ today.total || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">排队中</div>
        <div class="stat-value">{{ today.queued || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">运行中</div>
        <div class="stat-value">{{ today.running || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">成功</div>
        <div class="stat-value">{{ today.success || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">失败</div>
        <div class="stat-value">{{ today.failed || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">平均耗时</div>
        <div class="stat-value">{{ stats.avgDurationMs || 0 }}ms</div>
      </div>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div class="title">调度建议</div>
        <div class="toolbar-row">
          <van-button size="small" plain @click="runOnce" :loading="runningOnce">跑一轮 scheduler</van-button>
          <van-button size="small" type="primary" @click="load" :loading="loading">刷新</van-button>
        </div>
      </div>
      <van-empty v-if="!(stats.advice || []).length" description="暂无建议" />
      <div v-else class="bullet-list">
        <div v-for="item in stats.advice" :key="item" class="bullet-row">{{ item }}</div>
      </div>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title">最近失败任务</div>
      <van-empty v-if="!(stats.recentFailedJobs || []).length" description="暂无失败任务" />
      <div v-else class="section-list">
        <div v-for="job in stats.recentFailedJobs" :key="job.id" class="section-row">
          <div class="section-main">
            <div class="section-name">{{ job.hotelName || job.hotelId }}</div>
            <div class="section-sub">{{ job.source || '-' }} · {{ job.errorCode || '无错误码' }}</div>
            <div class="section-sub">{{ job.errorMessage || '-' }}</div>
          </div>
          <div class="section-side">{{ formatTime(job.queuedAt) }}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="title-row">
        <div class="title">采集任务列表</div>
        <div class="sub-text">第 {{ page }} / {{ totalPages }} 页</div>
      </div>
      <div class="toolbar-row">
        <select v-model="status" class="plain-select">
          <option value="">全部状态</option>
          <option value="queued">queued</option>
          <option value="running">running</option>
          <option value="success">success</option>
          <option value="failed">failed</option>
        </select>
        <select v-model="source" class="plain-select">
          <option value="">全部来源</option>
          <option value="scheduler">scheduler</option>
          <option value="manual">manual</option>
          <option value="monitor_add">monitor_add</option>
        </select>
        <van-button size="small" type="primary" @click="search">查询</van-button>
      </div>

      <van-skeleton v-if="loading && jobs.length === 0" title :row="4" />
      <van-empty v-else-if="!loading && jobs.length === 0" description="暂无采集任务" />
      <div v-else class="section-list">
        <div v-for="job in jobs" :key="job.id" class="section-row">
          <div class="section-main">
            <div class="section-name">{{ job.hotelName || job.hotelId }}</div>
            <div class="section-sub">{{ job.hotelId || '-' }} · {{ job.source || '-' }} · {{ job.status }}</div>
            <div class="section-sub">错误码 {{ job.errorCode || '-' }}</div>
          </div>
          <div class="section-side">
            <div>{{ job.durationMs || 0 }}ms</div>
            <div class="section-time">{{ formatTime(job.queuedAt) }}</div>
          </div>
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
import { getScrapeJobStats, getScrapeJobs, runScrapeJobsOnce } from '../services/admin'

const loading = ref(false)
const runningOnce = ref(false)
const stats = ref<any>({})
const jobs = ref<any[]>([])
const page = ref(1)
const limit = ref(10)
const total = ref(0)
const status = ref('')
const source = ref('')

const today = computed(() => stats.value?.today || {})
const totalPages = computed(() => Math.max(1, Math.ceil((total.value || 0) / (limit.value || 10))))

function formatTime(value: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

async function loadStats() {
  stats.value = await getScrapeJobStats()
}

async function loadJobs() {
  const res = await getScrapeJobs({
    status: status.value || undefined,
    source: source.value || undefined,
    limit: limit.value,
    offset: (page.value - 1) * limit.value,
  })
  jobs.value = res.jobs || []
  total.value = Number(res.total || 0)
}

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    await Promise.all([loadStats(), loadJobs()])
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

async function runOnce() {
  runningOnce.value = true
  try {
    await runScrapeJobsOnce()
    showToast('已触发一轮调度')
    await load()
  } catch (error: any) {
    showToast(error.message || '触发失败')
  } finally {
    runningOnce.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.stats-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.stat-card { background: #fff; border-radius: 12px; padding: 12px; box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06); }
.stat-label { font-size: 12px; color: #888; }
.stat-value { margin-top: 4px; font-size: 20px; font-weight: 700; color: #222; }
.toolbar-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.plain-select { min-width: 120px; flex: 1; border: 1px solid #ddd; border-radius: 8px; padding: 8px; background: #fff; }
.sub-text { font-size: 12px; color: #888; }
.bullet-list, .section-list { display: flex; flex-direction: column; gap: 8px; }
.bullet-row { font-size: 13px; line-height: 1.6; color: #444; padding: 8px 0; border-bottom: 1px solid #f2f3f5; }
.section-row { display: flex; justify-content: space-between; gap: 10px; border-bottom: 1px solid #f2f3f5; padding-bottom: 8px; }
.section-main { min-width: 0; flex: 1; }
.section-name { font-size: 13px; font-weight: 600; color: #222; }
.section-sub { margin-top: 4px; font-size: 12px; color: #666; }
.section-side { font-size: 12px; color: #666; text-align: right; }
.section-time { margin-top: 4px; color: #999; }
.pager-row { margin-top: 12px; display: flex; justify-content: space-between; }
</style>
