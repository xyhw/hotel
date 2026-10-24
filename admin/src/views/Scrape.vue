<template>
  <div class="page-container">
    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>采集任务概览（今日）</span>
          <el-button size="small" :loading="loading" @click="refreshAll">
            <el-icon><Refresh /></el-icon>
            刷新
          </el-button>
        </div>
      </template>

      <div class="stats-row" v-loading="loading">
        <el-statistic title="总任务" :value="stats.today?.total || 0" />
        <el-statistic title="排队中" :value="stats.today?.queued || 0" />
        <el-statistic title="运行中" :value="stats.today?.running || 0" />
        <el-statistic title="成功" :value="stats.today?.success || 0" />
        <el-statistic title="失败" :value="stats.today?.failed || 0" />
        <el-statistic title="平均耗时(ms)" :value="stats.avgDurationMs || 0" />
      </div>

      <div class="stats-row secondary observation-row" v-if="stats.observation">
        <el-statistic :title="`近${stats.observation.days}天采集耗时 P50(ms)`" :value="stats.observation.latency?.p50Ms ?? 0" />
        <el-statistic :title="`近${stats.observation.days}天采集耗时 P95(ms)`" :value="stats.observation.latency?.p95Ms ?? 0" />
        <el-statistic title="窗口单店日请求峰值" :value="stats.observation.hotelDailyRequests?.maxRequestsPerHotelPerDay || 0">
          <template #suffix><span> / {{ stats.observation.hotelDailyRequests?.dailyQuota || 500 }}</span></template>
        </el-statistic>
        <div class="mini-lines observation-hotels">
          <div v-for="row in stats.observation.hotelDailyRequests?.topHotels?.slice(0, 3) || []" :key="row.hotelId">
            {{ row.hotelId }}：{{ row.requests }} 次/日
          </div>
          <span class="observation-sample">样本 {{ stats.observation.sampleCount }} / {{ stats.observation.sampleLimit }} 条</span>
        </div>
      </div>

      <div class="stats-row secondary" v-if="stats.observation && (observationProviderRows.length || stats.observation.topFailingHotels?.length || observationErrorRows.length)">
        <el-card shadow="never" class="mini-card">
          <template #header>近窗口通道健康（provider/类型）</template>
          <div v-if="observationProviderRows.length" class="mini-lines">
            <div v-for="row in observationProviderRows" :key="`${row.providerId}/${row.jobType}`">
              {{ row.providerId }}/{{ row.jobType }}：{{ row.success }}/{{ row.success + row.failed }}（{{ row.successRate ?? '-' }}%）
            </div>
          </div>
          <el-empty v-else description="暂无数据" :image-size="36" />
        </el-card>
        <el-card shadow="never" class="mini-card">
          <template #header>近窗口失败 TOP 酒店</template>
          <div v-if="stats.observation.topFailingHotels?.length" class="mini-lines">
            <div v-for="row in stats.observation.topFailingHotels" :key="row.hotelId">
              {{ row.hotelName || row.hotelId }}：{{ row.failed }} 次
            </div>
          </div>
          <el-empty v-else description="暂无失败" :image-size="36" />
        </el-card>
        <el-card shadow="never" class="mini-card">
          <template #header>近窗口错误码分布</template>
          <div v-if="observationErrorRows.length" class="mini-lines">
            <div v-for="row in observationErrorRows" :key="row.errorCode">{{ row.errorCode }}：{{ row.count }}</div>
          </div>
          <el-empty v-else description="暂无失败样本" :image-size="36" />
        </el-card>
      </div>

      <div class="stats-row secondary" v-if="channelStats.length || cooldownStats.length || dedupeSummary.hasData">
        <el-card shadow="never" class="mini-card">
          <template #header>通道成功率</template>
          <div v-if="channelStats.length" class="mini-lines">
            <div v-for="row in channelStats" :key="row.channel">{{ row.channel }}：{{ row.success }}/{{ row.total }}（{{ row.successRate }}%）</div>
          </div>
          <el-empty v-else description="暂无数据" :image-size="36" />
        </el-card>
        <el-card shadow="never" class="mini-card">
          <template #header>Cooldown 命中</template>
          <div v-if="cooldownStats.length" class="mini-lines">
            <div v-for="row in cooldownStats" :key="row.channel">{{ row.channel }}：{{ row.count }}</div>
          </div>
          <el-empty v-else description="暂无命中" :image-size="36" />
        </el-card>
        <el-card shadow="never" class="mini-card">
          <template #header>去重命中</template>
          <div v-if="dedupeSummary.hasData" class="mini-lines">
            <div>唯一酒店：{{ dedupeSummary.mergedHotels }}</div>
            <div>关联订阅：{{ dedupeSummary.mergedSubscribers }}</div>
            <div>节省请求：{{ dedupeSummary.savedRequests }}</div>
            <div>共享采集：{{ dedupeSummary.sharedRuns }}</div>
          </div>
          <el-empty v-else description="暂无去重数据" :image-size="36" />
        </el-card>
      </div>

      <div class="hint-row">
        <el-alert
          title="效率建议"
          type="info"
          :closable="false"
          :description="efficiencyTips"
          show-icon
        />
      </div>

      <div class="hint-row" v-if="operationalAdvice.length">
        <el-alert
          title="运营建议"
          type="warning"
          :closable="false"
          :description="operationalAdvice.join('；')"
          show-icon
        />
      </div>
    </el-card>

    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>失败原因聚合（最近200条失败任务）</span>
          <el-button size="small" @click="loadFailedJobs" :loading="loading">刷新</el-button>
        </div>
      </template>

      <div class="code-tags" v-if="errorCodeStats.length">
        <el-tag
          v-for="row in errorCodeStats"
          :key="row.code"
          :type="tagType(row.code)"
          effect="plain"
          style="margin: 0 8px 8px 0;"
          @click="errorCodeFilter = row.code"
        >
          {{ row.code }} × {{ row.count }}
        </el-tag>
        <el-button size="small" text @click="errorCodeFilter = ''">清空筛选</el-button>
      </div>
      <el-empty v-else description="暂无失败任务" />
    </el-card>

    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>采集任务列表</span>
          <div class="filters">
            <el-select v-model="statusFilter" clearable placeholder="状态" style="width:120px" @change="handleFilterChange">
              <el-option label="排队中" value="queued" />
              <el-option label="运行中" value="running" />
              <el-option label="成功" value="success" />
              <el-option label="失败" value="failed" />
            </el-select>
            <el-input v-model="hotelIdFilter" placeholder="酒店ID" clearable style="width:160px" @keyup.enter="handleFilterChange" />
            <el-select v-model="sourceFilter" clearable placeholder="来源" style="width:130px" @change="handleFilterChange">
              <el-option label="scheduler" value="scheduler" />
              <el-option label="manual" value="manual" />
              <el-option label="monitor_add" value="monitor_add" />
            </el-select>
            <el-select v-model="errorCodeFilter" clearable placeholder="错误码" style="width:180px" @change="handleFilterChange">
              <el-option v-for="x in errorCodeStats" :key="x.errorCode" :label="`${x.errorCode} (${x.count})`" :value="x.errorCode" />
            </el-select>
            <el-button size="small" @click="handleFilterChange" :loading="loading">查询</el-button>
          </div>
        </div>
      </template>

      <el-table :data="jobs" border size="small" v-loading="loading" stripe table-layout="auto">
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ fmt(row.queuedAt) }}</template>
        </el-table-column>
        <el-table-column prop="hotelName" label="酒店" min-width="180" show-overflow-tooltip />
        <el-table-column prop="hotelId" label="酒店ID" width="130" show-overflow-tooltip />
        <el-table-column prop="source" label="来源" width="100" />
        <el-table-column label="状态" width="100" align="center">
          <template #default="{ row }">
            <el-tag :type="statusTag(row.status)">{{ row.status }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="durationMs" label="耗时(ms)" width="110" />
        <el-table-column prop="errorCode" label="错误码" width="160" show-overflow-tooltip>
          <template #default="{ row }">
            <el-tag v-if="row.errorCode" :type="tagType(row.errorCode)" size="small">{{ row.errorCode }}</el-tag>
            <span v-else>-</span>
          </template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <div class="table-summary">默认每页 10 条，便于快速扫读。</div>
        <el-pagination
          v-model:current-page="jobPage"
          v-model:page-size="jobPageSize"
          :page-sizes="[10, 20, 50]"
          :total="jobTotal"
          layout="total, sizes, prev, pager, next"
          @current-change="loadJobs"
          @size-change="handleJobSizeChange"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getScrapeJobStats, getScrapeJobs } from '../api/admin'

const loading = ref(false)
const stats = ref({ today: {}, avgDurationMs: 0 })
const jobs = ref([])
const jobTotal = ref(0)
const jobPage = ref(1)
const jobPageSize = ref(10)

const statusFilter = ref('')
const hotelIdFilter = ref('')
const errorCodeFilter = ref('')
const sourceFilter = ref('')

const fmt = (v) => (v ? new Date(v).toLocaleString('zh-CN') : '-')
const statusTag = (s) => ({ queued: 'info', running: 'warning', success: 'success', failed: 'danger' }[s] || 'info')
const tagType = (code) => {
  if (/TIMEOUT|NETWORK|UPSTREAM_5XX/i.test(code || '')) return 'warning'
  if (/RATE_LIMIT|API_BLOCKED/i.test(code || '')) return 'danger'
  if (/NOT_FOUND|FORBIDDEN/i.test(code || '')) return 'info'
  return 'primary'
}

const failedJobs = computed(() => stats.value?.recentFailedJobs || [])
const channelStats = computed(() => stats.value?.channelStats || [])
const cooldownStats = computed(() => stats.value?.cooldownStats || [])
const operationalAdvice = computed(() => stats.value?.advice || [])
const unknownChannelTotal = computed(() => Number(stats.value?.unknownChannelTotal || 0))
const dedupeSummary = computed(() => {
  const raw = stats.value?.dedupeStats || {}
  const mergedHotels = Number(raw.mergedHotels || 0)
  const mergedSubscribers = Number(raw.mergedSubscribers || 0)
  const savedRequests = Number(raw.savedRequests || 0)
  const sharedRuns = Number(raw.sharedRuns || 0)
  return {
    mergedHotels,
    mergedSubscribers,
    savedRequests,
    sharedRuns,
    hasData: mergedHotels > 0 || mergedSubscribers > 0 || savedRequests > 0 || sharedRuns > 0,
  }
})

const errorCodeStats = computed(() => stats.value?.errorCodeStats || [])

const observationProviderRows = computed(() => stats.value?.observation?.providerJobTypeStats || [])

const observationErrorRows = computed(() => stats.value?.observation?.errorCodeStats || [])

const efficiencyTips = computed(() => {
  const total = Number(stats.value?.today?.total || 0)
  const failed = Number(stats.value?.today?.failed || 0)
  const running = Number(stats.value?.today?.running || 0)
  const avg = Number(stats.value?.avgDurationMs || 0)
  const failRate = total > 0 ? (failed / total) * 100 : 0

  const tips = []
  if (failRate >= 20) tips.push(`失败率 ${failRate.toFixed(1)}%，建议优先处理 Top 错误码并做重试策略分级。`)
  if (avg >= 30000) tips.push(`平均耗时 ${avg}ms 偏高，建议降低单轮采集酒店数或增加并发上限的保护阈值。`)
  if (running >= 20) tips.push(`运行中任务 ${running} 较多，建议检查调度间隔与队列积压。`)
  if (unknownChannelTotal.value > 0) tips.push(`有 ${unknownChannelTotal.value} 条旧任务未记录通道，当前通道统计已自动排除。`)
  if (!tips.length) tips.push('当前采集效率稳定，可重点优化失败任务的错误码治理。')
  return tips.join(' ')
})

async function loadStats() {
  const res = await getScrapeJobStats()
  stats.value = res || { today: {}, avgDurationMs: 0 }
}

async function loadJobs() {
  const params = {
    limit: jobPageSize.value,
    offset: (jobPage.value - 1) * jobPageSize.value,
  }
  if (statusFilter.value) params.status = statusFilter.value
  if (hotelIdFilter.value) params.hotelId = hotelIdFilter.value.trim()
  if (errorCodeFilter.value) params.errorCode = errorCodeFilter.value
  if (sourceFilter.value) params.source = sourceFilter.value
  const res = await getScrapeJobs(params)
  jobs.value = res.jobs || []
  jobTotal.value = Number(res.total || 0)
}

function handleFilterChange() {
  jobPage.value = 1
  loadJobs()
}

function handleJobSizeChange() {
  jobPage.value = 1
  loadJobs()
}

async function refreshAll() {
  loading.value = true
  try {
    await Promise.all([loadStats(), loadJobs()])
  } catch (e) {
    ElMessage.error('采集任务数据加载失败')
  } finally {
    loading.value = false
  }
}

onMounted(refreshAll)
</script>

<style scoped>
.card-header { display:flex; justify-content:space-between; align-items:center; gap:10px; font-weight:600; }
.stats-row { display:grid; grid-template-columns: repeat(6, minmax(120px, 1fr)); gap:12px; }
.stats-row.secondary { grid-template-columns: repeat(3, minmax(240px, 1fr)); margin-top: 12px; }
.observation-row { grid-template-columns: repeat(4, minmax(150px, 1fr)); align-items: center; }
.observation-hotels { font-size: 12px; color: #606266; }
.observation-sample { color: #909399; font-size: 12px; }
.mini-card :deep(.el-card__header) { padding: 10px 14px; font-weight: 600; }
.mini-card :deep(.el-card__body) { padding: 10px 14px; }
.mini-lines { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.hint-row { margin-top: 12px; }
.filters { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.code-tags { margin-top: 4px; }
.table-footer { margin-top: 14px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.table-summary { font-size:12px; color:#909399; }
</style>
