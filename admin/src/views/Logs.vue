<template>
  <div class="page-container">
    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>服务日志（PM2）</span>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <el-select v-model="serviceFilter" style="width:120px" @change="loadServiceLogs">
              <el-option label="Backend" value="backend" />
              <el-option label="H5" value="h5" />
              <el-option label="Admin" value="admin" />
            </el-select>
            <el-select v-model="streamFilter" style="width:120px" @change="loadServiceLogs">
              <el-option label="错误日志" value="err" />
              <el-option label="输出日志" value="out" />
              <el-option label="全部" value="both" />
            </el-select>
            <el-input-number v-model="serviceLines" :min="20" :max="500" :step="20" controls-position="right" style="width:120px" @change="loadServiceLogs" />
            <el-input v-model="serviceKeyword" placeholder="过滤关键字（error/timeout）" clearable style="width:220px" />
            <el-button size="small" @click="setQuickKeyword('error')">error</el-button>
            <el-button size="small" @click="setQuickKeyword('warn')">warn</el-button>
            <el-button size="small" @click="setQuickKeyword('timeout')">timeout</el-button>
            <el-button size="small" type="warning" @click="copyRecentExceptions">复制最近异常</el-button>
            <el-button @click="loadServiceLogs" :loading="serviceLoading" size="small"><el-icon><Refresh /></el-icon> 刷新</el-button>
          </div>
        </div>
      </template>

      <div class="exception-summary" v-if="exceptionSummary.total > 0">
        <div class="summary-title">最近异常摘要（{{ exceptionSummary.total }} 条）</div>
        <div class="summary-meta">
          <span>最近时间：{{ exceptionSummary.latestTime || '-' }}</span>
          <span>过滤关键字：{{ serviceKeyword || '未过滤' }}</span>
        </div>
        <div class="summary-tags">
          <el-tag type="danger" effect="plain">error {{ exceptionSummary.errorCount }}</el-tag>
          <el-tag type="warning" effect="plain">warn {{ exceptionSummary.warnCount }}</el-tag>
          <el-tag type="info" effect="plain">timeout {{ exceptionSummary.timeoutCount }}</el-tag>
          <el-tag type="info" effect="plain">exception {{ exceptionSummary.exceptionCount }}</el-tag>
        </div>
      </div>

      <el-row :gutter="12">
        <el-col :span="12" v-if="streamFilter !== 'out'">
          <div class="log-title">错误日志（{{ serviceMeta.errFile || '-' }}）</div>
          <pre class="log-box err" v-loading="serviceLoading">{{ errLogText || '暂无错误日志' }}</pre>
        </el-col>
        <el-col :span="streamFilter === 'both' ? 12 : 24" v-if="streamFilter !== 'err'">
          <div class="log-title">输出日志（{{ serviceMeta.outFile || '-' }}）</div>
          <pre class="log-box">{{ outLogText || '暂无输出日志' }}</pre>
        </el-col>
      </el-row>
    </el-card>

    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>RangeAdvice 生成日志</span>
          <el-button @click="loadRangeLogs" :loading="rangeLoading" size="small"><el-icon><Refresh /></el-icon> 刷新</el-button>
        </div>
      </template>

      <div class="table-toolbar compact">
        <el-input v-model="rangeKeyword" placeholder="搜酒店/原因/模型" clearable style="width:220px" @keyup.enter="loadRangeLogs" />
        <el-button size="small" @click="loadRangeLogs" :loading="rangeLoading">查询</el-button>
      </div>

      <el-table :data="rangeLogs" v-loading="rangeLoading" size="small" border stripe table-layout="auto">
        <el-table-column label="时间" width="180">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</template>
        </el-table-column>
        <el-table-column prop="hotelName" label="酒店" min-width="180" show-overflow-tooltip />
        <el-table-column prop="scope" label="范围" width="100" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="rangeStatusType(row.status)" size="small">{{ row.status }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="缓存" width="80">
          <template #default="{ row }">{{ row.cacheHit ? '命中' : '未命中' }}</template>
        </el-table-column>
        <el-table-column label="LLM" width="80">
          <template #default="{ row }">{{ row.usedLlm ? '是' : '否' }}</template>
        </el-table-column>
        <el-table-column prop="durationMs" label="耗时(ms)" width="100" />
        <el-table-column prop="model" label="模型" width="180" show-overflow-tooltip />
        <el-table-column prop="reason" label="原因/错误" min-width="220" show-overflow-tooltip />
      </el-table>
      <div class="table-footer">
        <div class="table-summary">RangeAdvice 日志默认每页 10 条。</div>
        <el-pagination
          v-model:current-page="rangePage"
          v-model:page-size="rangePageSize"
          :page-sizes="[10, 20, 50]"
          :total="rangeTotal"
          layout="total, sizes, prev, pager, next"
          @current-change="loadRangeLogs"
          @size-change="handleRangeSizeChange"
        />
      </div>
    </el-card>

    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>AI 建议反馈</span>
          <el-button @click="loadFeedbackLogs" :loading="feedbackLoading" size="small"><el-icon><Refresh /></el-icon> 刷新</el-button>
        </div>
      </template>

      <div class="table-toolbar compact">
        <el-select v-model="feedbackFilter" placeholder="反馈类型" clearable style="width:120px" @change="loadFeedbackLogs">
          <el-option label="认可" value="like" />
          <el-option label="不认可" value="dislike" />
        </el-select>
        <el-input v-model="feedbackKeyword" placeholder="搜酒店/摘要/备注/模型" clearable style="width:240px" @keyup.enter="loadFeedbackLogs" />
        <el-button size="small" @click="loadFeedbackLogs" :loading="feedbackLoading">查询</el-button>
        <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap;">
          <el-tag type="success" effect="plain">认可 {{ feedbackSummary.like }}</el-tag>
          <el-tag type="danger" effect="plain">不认可 {{ feedbackSummary.dislike }}</el-tag>
          <el-tag type="info" effect="plain">总计 {{ feedbackSummary.total }}</el-tag>
        </div>
      </div>

      <div class="table-toolbar compact" v-if="feedbackAttribution.signals?.length || feedbackAttribution.scopes?.length || feedbackAttribution.sources?.length || feedbackAttribution.patterns?.length">
        <el-card shadow="never" style="width:100%;">
          <template #header>
            <div class="card-header">
              <span>反馈归因榜</span>
            </div>
          </template>
          <el-row :gutter="12">
            <el-col :span="6" v-if="feedbackAttribution.signals?.length">
              <div class="table-summary" style="margin-bottom:8px;">signals</div>
              <div v-for="row in feedbackAttribution.signals.slice(0, 8)" :key="`signal-${row.name}`" class="attr-row">
                <span>{{ row.name }}</span>
                <span>{{ row.approvalRate }}% · {{ row.total }}</span>
              </div>
            </el-col>
            <el-col :span="6" v-if="feedbackAttribution.patterns?.length">
              <div class="table-summary" style="margin-bottom:8px;">patterns</div>
              <div v-for="row in feedbackAttribution.patterns.slice(0, 8)" :key="`pattern-${row.name}`" class="attr-row">
                <span>{{ row.name }}</span>
                <span>{{ row.approvalRate }}% · {{ row.total }}</span>
              </div>
            </el-col>
            <el-col :span="6" v-if="feedbackAttribution.scopes?.length">
              <div class="table-summary" style="margin-bottom:8px;">scope</div>
              <div v-for="row in feedbackAttribution.scopes.slice(0, 8)" :key="`scope-${row.name}`" class="attr-row">
                <span>{{ row.name }}</span>
                <span>{{ row.approvalRate }}% · {{ row.total }}</span>
              </div>
            </el-col>
            <el-col :span="6" v-if="feedbackAttribution.sources?.length">
              <div class="table-summary" style="margin-bottom:8px;">source</div>
              <div v-for="row in feedbackAttribution.sources.slice(0, 8)" :key="`source-${row.name}`" class="attr-row">
                <span>{{ row.name }}</span>
                <span>{{ row.approvalRate }}% · {{ row.total }}</span>
              </div>
            </el-col>
          </el-row>
        </el-card>
      </div>

      <el-table :data="feedbackLogs" v-loading="feedbackLoading" size="small" border stripe table-layout="auto">
        <el-table-column label="时间" width="180">
          <template #default="{ row }">{{ new Date(row.updatedAt || row.createdAt).toLocaleString('zh-CN') }}</template>
        </el-table-column>
        <el-table-column prop="hotelName" label="酒店" min-width="180" show-overflow-tooltip />
        <el-table-column label="反馈" width="90">
          <template #default="{ row }">
            <el-tag :type="row.feedback === 'like' ? 'success' : 'danger'" size="small">{{ row.feedback === 'like' ? '认可' : '不认可' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="headline" label="建议摘要" min-width="220" show-overflow-tooltip />
        <el-table-column prop="note" label="用户备注" min-width="220" show-overflow-tooltip />
        <el-table-column prop="model" label="模型" width="180" show-overflow-tooltip />
        <el-table-column label="signals" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ (row.reasonSignals || []).join(', ') || '-' }}</template>
        </el-table-column>
      </el-table>
      <div class="table-footer">
        <div class="table-summary">用于判断哪些 AI 建议被认可、哪些经常被打回。</div>
        <el-pagination
          v-model:current-page="feedbackPage"
          v-model:page-size="feedbackPageSize"
          :page-sizes="[10, 20, 50]"
          :total="feedbackTotal"
          layout="total, sizes, prev, pager, next"
          @current-change="loadFeedbackLogs"
          @size-change="handleFeedbackSizeChange"
        />
      </div>
    </el-card>

    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>采集失败任务</span>
          <el-button @click="loadFailedJobs" :loading="jobLoading" size="small"><el-icon><Refresh /></el-icon> 刷新</el-button>
        </div>
      </template>

      <el-table :data="failedJobs" v-loading="jobLoading" size="small" border stripe table-layout="auto">
        <el-table-column label="时间" width="180">
          <template #default="{ row }">{{ new Date(row.queuedAt).toLocaleString('zh-CN') }}</template>
        </el-table-column>
        <el-table-column prop="hotelName" label="酒店" min-width="220" show-overflow-tooltip />
        <el-table-column prop="hotelId" label="酒店ID" width="140" show-overflow-tooltip />
        <el-table-column prop="source" label="来源" width="100" />
        <el-table-column prop="errorMessage" label="错误信息" min-width="280" show-overflow-tooltip>
          <template #default="{ row }">
            <el-text type="danger" size="small">{{ row.errorMessage || '-' }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="errorCode" label="错误码" width="180" show-overflow-tooltip />
      </el-table>
      <div class="table-footer">
        <div class="table-summary">失败任务默认展示最近 10 条。</div>
        <el-pagination
          v-model:current-page="jobPage"
          v-model:page-size="jobPageSize"
          :page-sizes="[10, 20, 50]"
          :total="jobTotal"
          layout="total, sizes, prev, pager, next"
          @current-change="loadFailedJobs"
          @size-change="handleFailedJobSizeChange"
        />
      </div>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>操作日志 <el-tag size="small" type="info">共 {{ total }} 条</el-tag></span>
          <div style="display:flex;gap:12px;align-items:center">
            <el-select v-model="filterAction" placeholder="操作类型" clearable style="width:150px" @change="loadLogs">
              <el-option label="添加酒店" value="monitor.add" />
              <el-option label="移除酒店" value="monitor.remove" />
              <el-option label="触发采集" value="scrape.trigger" />
              <el-option label="修改套餐" value="admin.user.plan" />
            </el-select>
            <el-select v-model="filterResult" placeholder="结果" clearable style="width:100px" @change="loadLogs">
              <el-option label="成功" value="success" />
              <el-option label="失败" value="fail" />
            </el-select>
            <el-button @click="loadLogs" :loading="loading" size="small"><el-icon><Refresh /></el-icon> 刷新</el-button>
          </div>
        </div>
      </template>

      <el-table :data="logs" v-loading="loading" size="small" border stripe table-layout="auto">
        <el-table-column label="时间" width="180">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</template>
        </el-table-column>
        <el-table-column label="操作" width="140">
          <template #default="{ row }">
            <el-tag :type="actionType(row.action)" size="small">{{ actionLabel(row.action) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="target" label="操作对象" width="160" show-overflow-tooltip />
        <el-table-column label="结果" width="80" align="center">
          <template #default="{ row }">
            <el-tag :type="row.result === 'success' ? 'success' : 'danger'" size="small">
              {{ row.result === 'success' ? '成功' : '失败' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="详情" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            <el-text size="small" type="info">{{ JSON.stringify(row.detail) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="message" label="错误信息" width="160" show-overflow-tooltip>
          <template #default="{ row }">
            <el-text type="danger" size="small" v-if="row.message">{{ row.message }}</el-text>
            <span v-else>-</span>
          </template>
        </el-table-column>
      </el-table>

      <div style="margin-top:16px;display:flex;justify-content:flex-end">
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next"
          @current-change="loadLogs"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import { ElMessage } from 'element-plus'
import request from '../api/request'
import { getScrapeJobs, getRangeAdviceLogs, getAiAdviceFeedbacks, getServiceLogs } from '../api/admin'

const loading = ref(false)
const jobLoading = ref(false)
const rangeLoading = ref(false)
const serviceLoading = ref(false)

const logs = ref([])
const failedJobs = ref([])
const rangeLogs = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const filterAction = ref('')
const filterResult = ref('')

const rangeTotal = ref(0)
const rangePage = ref(1)
const rangePageSize = ref(10)
const rangeKeyword = ref('')

const feedbackLoading = ref(false)
const feedbackLogs = ref([])
const feedbackTotal = ref(0)
const feedbackPage = ref(1)
const feedbackPageSize = ref(10)
const feedbackKeyword = ref('')
const feedbackFilter = ref('')
const feedbackSummary = ref({ like: 0, dislike: 0, total: 0 })
const feedbackAttribution = ref({ signals: [], scopes: [], sources: [], patterns: [] })

const jobTotal = ref(0)
const jobPage = ref(1)
const jobPageSize = ref(10)

const serviceFilter = ref('backend')
const streamFilter = ref('err')
const serviceLines = ref(120)
const serviceKeyword = ref('')
const serviceMeta = ref({ outFile: '', errFile: '', timestamp: '' })
const outLines = ref([])
const errLines = ref([])

const filterByKeyword = (lines) => {
  const kw = String(serviceKeyword.value || '').trim().toLowerCase()
  if (!kw) return lines
  return lines.filter(line => String(line || '').toLowerCase().includes(kw))
}

const outLogText = computed(() => filterByKeyword(outLines.value).join('\n'))
const errLogText = computed(() => filterByKeyword(errLines.value).join('\n'))

const exceptionSummary = computed(() => {
  const lines = [...filterByKeyword(errLines.value), ...filterByKeyword(outLines.value)]
    .filter(Boolean)
    .filter((line) => /error|warn|timeout|exception|failed|not found/i.test(String(line)))
  const pickTime = (line) => {
    const s = String(line || '')
    const m = s.match(/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/)
    return m?.[0] || ''
  }
  return {
    total: lines.length,
    latestTime: lines.length ? (pickTime(lines[lines.length - 1]) || '-') : '-',
    errorCount: lines.filter((x) => /error|failed|not found/i.test(String(x))).length,
    warnCount: lines.filter((x) => /warn/i.test(String(x))).length,
    timeoutCount: lines.filter((x) => /timeout/i.test(String(x))).length,
    exceptionCount: lines.filter((x) => /exception/i.test(String(x))).length,
  }
})

const ACTION_LABELS = {
  'monitor.add': '添加酒店',
  'monitor.remove': '移除酒店',
  'scrape.trigger': '触发采集',
  'admin.user.plan': '修改套餐',
}
const ACTION_TYPES = {
  'monitor.add': 'success',
  'monitor.remove': 'danger',
  'scrape.trigger': 'primary',
  'admin.user.plan': 'warning',
}

function actionLabel(a) { return ACTION_LABELS[a] || a }
function actionType(a) { return ACTION_TYPES[a] || '' }
function rangeStatusType(s) {
  if (s === 'success') return 'success'
  if (s === 'cache_hit') return 'info'
  if (s === 'fallback') return 'warning'
  if (s === 'error') return 'danger'
  return ''
}

function setQuickKeyword(kw) {
  serviceKeyword.value = kw
}

async function copyRecentExceptions() {
  const lines = [...errLines.value, ...outLines.value]
    .filter(Boolean)
    .filter((line) => /error|warn|timeout|exception|failed|not found/i.test(String(line)))
    .slice(-80)
  if (!lines.length) {
    ElMessage.info('当前没有可复制的异常摘要')
    return
  }
  const text = lines.join('\n')
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('最近异常已复制到剪贴板')
  } catch {
    ElMessage.warning('复制失败，请手动选中文本复制')
  }
}

async function loadServiceLogs() {
  serviceLoading.value = true
  try {
    const res = await getServiceLogs({
      service: serviceFilter.value,
      stream: streamFilter.value,
      lines: serviceLines.value,
    })
    serviceMeta.value = {
      outFile: res.outFile || '',
      errFile: res.errFile || '',
      timestamp: res.timestamp || '',
    }
    outLines.value = Array.isArray(res.outLines) ? res.outLines : []
    errLines.value = Array.isArray(res.errLines) ? res.errLines : []
  } catch (e) {
    ElMessage.error('获取服务日志失败')
  } finally {
    serviceLoading.value = false
  }
}

async function loadRangeLogs() {
  rangeLoading.value = true
  try {
    const res = await getRangeAdviceLogs({
      limit: rangePageSize.value,
      offset: (rangePage.value - 1) * rangePageSize.value,
      q: rangeKeyword.value || undefined,
    })
    rangeLogs.value = res.logs || []
    rangeTotal.value = Number(res.total || 0)
  } catch (e) {
    ElMessage.error('获取 RangeAdvice 日志失败')
  } finally {
    rangeLoading.value = false
  }
}

async function loadFeedbackLogs() {
  feedbackLoading.value = true
  try {
    const res = await getAiAdviceFeedbacks({
      limit: feedbackPageSize.value,
      offset: (feedbackPage.value - 1) * feedbackPageSize.value,
      feedback: feedbackFilter.value || undefined,
      q: feedbackKeyword.value || undefined,
    })
    feedbackLogs.value = res.logs || []
    feedbackTotal.value = Number(res.total || 0)
    feedbackSummary.value = res.summary || { like: 0, dislike: 0, total: 0 }
    feedbackAttribution.value = res.attribution || { signals: [], scopes: [], sources: [], patterns: [] }
  } catch (e) {
    ElMessage.error('获取 AI 建议反馈失败')
  } finally {
    feedbackLoading.value = false
  }
}

async function loadFailedJobs() {
  jobLoading.value = true
  try {
    const res = await getScrapeJobs({
      status: 'failed',
      limit: jobPageSize.value,
      offset: (jobPage.value - 1) * jobPageSize.value,
    })
    failedJobs.value = res.jobs || []
    jobTotal.value = Number(res.total || 0)
  } catch (e) {
    ElMessage.error('获取采集失败任务失败')
  } finally {
    jobLoading.value = false
  }
}

async function loadLogs() {
  loading.value = true
  try {
    const res = await request.get('/admin/logs', {
      params: { page: page.value, limit: pageSize.value, action: filterAction.value || undefined, result: filterResult.value || undefined }
    })
    logs.value = res.logs || []
    total.value = res.total || 0
  } catch (e) {
    ElMessage.error('获取日志失败')
  } finally {
    loading.value = false
  }
}

function handleRangeSizeChange() {
  rangePage.value = 1
  loadRangeLogs()
}

function handleFeedbackSizeChange() {
  feedbackPage.value = 1
  loadFeedbackLogs()
}

function handleFailedJobSizeChange() {
  jobPage.value = 1
  loadFailedJobs()
}

onMounted(() => {
  loadServiceLogs()
  loadLogs()
  loadFailedJobs()
  loadRangeLogs()
  loadFeedbackLogs()
})
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
.log-title { font-size: 12px; color: #666; margin-bottom: 6px; }
.log-box {
  margin: 0;
  background: #0f172a;
  color: #d1d5db;
  border-radius: 8px;
  padding: 10px;
  min-height: 180px;
  max-height: 320px;
  overflow: auto;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.log-box.err { color: #fecaca; }
.exception-summary {
  margin-bottom: 10px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 8px;
  padding: 10px;
}
.summary-title { font-size: 13px; font-weight: 600; color: #9a3412; }
.summary-meta { margin-top: 6px; display: flex; gap: 12px; font-size: 12px; color: #7c2d12; flex-wrap: wrap; }
.summary-tags { margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap; }
.table-toolbar.compact { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:12px; }
.attr-row { display:flex; justify-content:space-between; gap:12px; padding:6px 0; border-bottom:1px dashed #ebeef5; font-size:12px; color:#606266; }
.attr-row:last-child { border-bottom:none; }
.table-footer { margin-top: 14px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.table-summary { font-size:12px; color:#909399; }
</style>
