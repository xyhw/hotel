<template>
  <div class="page">
    <header class="page-header">
      <h2>运营总览</h2>
      <button class="btn" :disabled="loading" @click="load">{{ loading ? '刷新中...' : '刷新' }}</button>
    </header>

    <p v-if="error" class="error">{{ error }}</p>

    <section class="cards">
      <div class="card">
        <div class="label">我的酒店数（监控项）</div>
        <div class="value">{{ stats.hotels }}</div>
      </div>
      <div class="card">
        <div class="label">总采集次数</div>
        <div class="value">{{ stats.runs }}</div>
      </div>
      <div class="card">
        <div class="label">最近采集时间</div>
        <div class="value small">{{ fmtTime(stats.lastRunAt) }}</div>
      </div>
      <div class="card">
        <div class="label">本月积分消费</div>
        <div class="value">{{ stats.monthCredits }}</div>
        <div class="value-note">旧现金收入 ¥{{ stats.legacyCashRevenueYuan }}</div>
      </div>
    </section>

    <section class="panel" style="margin-bottom: 16px;">
      <div class="panel-header">
        <h3>集团拆分</h3>
      </div>
      <table class="table compact-table">
        <thead>
          <tr>
            <th>集团</th>
            <th>我的酒店（监控项）</th>
            <th>订阅数</th>
            <th>活跃订阅</th>
            <th>今日采集</th>
            <th>采集健康</th>
            <th>最近采集</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in providerSummary" :key="row.providerId">
            <td>{{ row.providerLabel }}</td>
            <td>{{ row.hotelCount }}</td>
            <td>{{ row.monitorCount }}</td>
            <td>{{ row.activeMonitorCount }}</td>
            <td>{{ row.todayScrapes }}</td>
            <td class="health-cell">
              <template v-if="row.health">
                <span class="health-rate" :class="healthRateClass(row.health.successRate)">{{ row.health.successRate ?? '-' }}%</span>
                <span class="health-sub">失败 {{ row.health.failedCount ?? 0 }} · 僵尸 {{ row.health.orphanedCount ?? 0 }} · 均耗 {{ row.health.avgDurationMs ?? 0 }}ms</span>
                <span v-if="row.health.topErrors?.length" class="health-sub err">Top: {{ row.health.topErrors.map(e => `${e.label}×${e.count}`).join('、') }}</span>
              </template>
              <span v-else class="health-sub">-</span>
            </td>
            <td>{{ fmtTime(row.latestScrapedAt || row.latestMonitorAt) }}</td>
          </tr>
          <tr v-if="!providerSummary.length && !loading">
            <td colspan="6" class="empty">暂无分组数据</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="panel" style="margin-bottom: 16px;">
      <div class="panel-header">
        <h3>AI 建议概览（近24小时）</h3>
      </div>
      <div class="cards ai-cards">
        <div class="card ai-card">
          <div class="label">建议总数</div>
          <div class="value">{{ aiSummary.last24hTotal }}</div>
        </div>
        <div class="card ai-card">
          <div class="label">缓存命中</div>
          <div class="value">{{ aiSummary.cacheHits }}</div>
        </div>
        <div class="card ai-card">
          <div class="label">LLM 使用</div>
          <div class="value">{{ aiSummary.llmUsed }}</div>
        </div>
        <div class="card ai-card">
          <div class="label">平均耗时</div>
          <div class="value">{{ aiSummary.avgDurationMs }}ms</div>
        </div>
        <div class="card ai-card warning">
          <div class="label">回退次数</div>
          <div class="value">{{ aiSummary.fallback }}</div>
        </div>
        <div class="card ai-card danger">
          <div class="label">错误次数</div>
          <div class="value">{{ aiSummary.error }}</div>
        </div>
        <div class="card ai-card">
          <div class="label">overview 缓存</div>
          <div class="value">{{ aiSummary.overviewCacheEntries }}</div>
        </div>
        <div class="card ai-card">
          <div class="label">detail 缓存</div>
          <div class="value">{{ aiSummary.detailCacheEntries }}</div>
        </div>
        <div class="card ai-card success">
          <div class="label">认可数</div>
          <div class="value">{{ aiSummary.feedbackLike }}</div>
        </div>
        <div class="card ai-card danger">
          <div class="label">不认可数</div>
          <div class="value">{{ aiSummary.feedbackDislike }}</div>
        </div>
        <div class="card ai-card">
          <div class="label">建议命中率</div>
          <div class="value">{{ aiSummary.feedbackApprovalRate }}%</div>
        </div>
      </div>

      <div class="subgrid two-cols">
        <div class="subpanel" v-if="aiSummary.lowApprovalSignals?.length">
          <div class="subpanel-title">误判来源榜（近24小时）</div>
          <table class="table compact-table">
            <thead>
              <tr>
                <th>signal</th>
                <th>认可</th>
                <th>不认可</th>
                <th>认可率</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in aiSummary.lowApprovalSignals" :key="`low-${row.name}`">
                <td>{{ row.name }}</td>
                <td>{{ row.like }}</td>
                <td>{{ row.dislike }}</td>
                <td>{{ row.approvalRate }}%</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="subpanel" v-if="aiSummary.highApprovalSignals?.length">
          <div class="subpanel-title">高命中来源榜（近24小时）</div>
          <table class="table compact-table">
            <thead>
              <tr>
                <th>signal</th>
                <th>认可</th>
                <th>不认可</th>
                <th>认可率</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in aiSummary.highApprovalSignals" :key="`high-${row.name}`">
                <td>{{ row.name }}</td>
                <td>{{ row.like }}</td>
                <td>{{ row.dislike }}</td>
                <td>{{ row.approvalRate }}%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="subgrid two-cols">
        <div class="subpanel" v-if="aiSummary.topPatterns?.length">
          <div class="subpanel-title">组合规则榜</div>
          <table class="table compact-table">
            <thead>
              <tr>
                <th>pattern</th>
                <th>总量</th>
                <th>认可率</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in aiSummary.topPatterns" :key="`pattern-${row.name}`">
                <td>{{ row.name }}</td>
                <td>{{ row.total }}</td>
                <td>{{ row.approvalRate }}%</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="subpanel" v-if="aiSummary.thresholdSnapshots?.length">
          <div class="subpanel-title">阈值漂移</div>
          <div v-for="group in aiSummary.thresholdSnapshots" :key="group.scope" class="threshold-group">
            <div class="threshold-group-title">{{ group.scope }}</div>
            <div v-for="row in group.rows" :key="`${group.scope}-${row.key}`" class="threshold-row">
              <span>{{ row.key }}</span>
              <span>base {{ row.baseline }} → now {{ row.current }}（{{ row.drift > 0 ? '+' : '' }}{{ row.drift }}）</span>
            </div>
          </div>
        </div>
      </div>

      <div class="subgrid two-cols">
        <div class="subpanel" v-if="aiSummary.scopeAttribution?.length">
          <div class="subpanel-title">按 scope 反馈</div>
          <table class="table compact-table">
            <thead>
              <tr>
                <th>scope</th>
                <th>总量</th>
                <th>认可率</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in aiSummary.scopeAttribution" :key="`scope-${row.name}`">
                <td>{{ row.name }}</td>
                <td>{{ row.total }}</td>
                <td>{{ row.approvalRate }}%</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="subpanel" v-if="aiSummary.sourceAttribution?.length">
          <div class="subpanel-title">按入口来源反馈</div>
          <table class="table compact-table">
            <thead>
              <tr>
                <th>source</th>
                <th>总量</th>
                <th>认可率</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in aiSummary.sourceAttribution" :key="`source-${row.name}`">
                <td>{{ row.name }}</td>
                <td>{{ row.total }}</td>
                <td>{{ row.approvalRate }}%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="subpanel" v-if="aiRecentLogs.length">
        <div class="subpanel-title">最近 AI 建议日志</div>
        <table class="table compact-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>酒店</th>
              <th>状态</th>
              <th>缓存</th>
              <th>LLM</th>
              <th>耗时</th>
              <th>原因</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in aiRecentLogs" :key="row.id">
              <td>{{ fmtTime(row.createdAt) }}</td>
              <td>{{ row.hotelName || row.hotelId || '-' }}</td>
              <td>{{ row.status }}</td>
              <td>{{ row.cacheHit ? '命中' : '未命中' }}</td>
              <td>{{ row.usedLlm ? '是' : '否' }}</td>
              <td>{{ row.durationMs || 0 }}ms</td>
              <td>{{ row.reason || '-' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <h3>最近监控</h3>
      <table class="table">
        <thead>
          <tr>
            <th>酒店</th>
            <th>城市</th>
            <th>状态</th>
            <th>最近采集</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in recentMonitors" :key="row._id || row.id">
            <td>{{ row.hotelName || '-' }}</td>
            <td>{{ row.city || '-' }}</td>
            <td>{{ row.enabled === false ? '停用' : '启用' }}</td>
            <td>{{ fmtTime(row.lastRunAt || row.updatedAt) }}</td>
          </tr>
          <tr v-if="!recentMonitors.length && !loading">
            <td colspan="4" class="empty">暂无数据</td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { getDashboard, getAiAdviceOverview } from '../api/admin'

const loading = ref(false)
const error = ref('')

const stats = ref({
  hotels: 0,
  runs: 0,
  lastRunAt: null,
  monthCredits: 0,
  legacyCashRevenueYuan: 0,
})

const aiSummary = ref({
  last24hTotal: 0,
  cacheHits: 0,
  llmUsed: 0,
  avgDurationMs: 0,
  success: 0,
  fallback: 0,
  error: 0,
  overviewCacheEntries: 0,
  detailCacheEntries: 0,
  feedbackLike: 0,
  feedbackDislike: 0,
  feedbackTotal: 0,
  feedbackApprovalRate: 0,
  lowApprovalSignals: [],
  highApprovalSignals: [],
  topPatterns: [],
  thresholdSnapshots: [],
  scopeAttribution: [],
  sourceAttribution: [],
})

const aiRecentLogs = ref([])
const recentMonitors = ref([])
const providerSummary = ref([])

// v2 M5：采集成功率徽标分级（<80 danger / 80-95 warning / >=95 success；null 无任务显示 -）
const healthRateClass = (rate) => {
  if (rate == null) return 'muted'
  if (rate >= 95) return 'ok'
  if (rate >= 80) return 'warn'
  return 'bad'
}

function fmtTime(v) {
  if (!v) return '-'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('zh-CN', { hour12: false })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [dashboard, aiOverview] = await Promise.all([
      getDashboard(),
      getAiAdviceOverview(),
    ])

    const payload = dashboard || {}
    const ms = payload.monitorSummary || {}
    const rs = payload.runSummary || {}
    const summary = payload.aiAdviceSummary || aiOverview?.summary || {}

    stats.value = {
      hotels: Number(ms.hotelCount) || 0,
      runs: Number(rs.totalRuns) || 0,
      lastRunAt: rs.lastRunAt || null,
      monthCredits: Number(payload?.stats?.monthCredits || payload?.stats?.monthRevenue || 0),
      legacyCashRevenueYuan: Number(payload?.stats?.legacyCashRevenueYuan || 0).toFixed(2),
    }

    aiSummary.value = {
      last24hTotal: Number(summary.last24hTotal || 0),
      cacheHits: Number(summary.cacheHits || 0),
      llmUsed: Number(summary.llmUsed || 0),
      avgDurationMs: Number(summary.avgDurationMs || 0),
      success: Number(summary.success || 0),
      fallback: Number(summary.fallback || 0),
      error: Number(summary.error || 0),
      overviewCacheEntries: Number(summary.overviewCacheEntries || 0),
      detailCacheEntries: Number(summary.detailCacheEntries || 0),
      feedbackLike: Number(summary.feedbackLike || 0),
      feedbackDislike: Number(summary.feedbackDislike || 0),
      feedbackTotal: Number(summary.feedbackTotal || 0),
      feedbackApprovalRate: Number(summary.feedbackApprovalRate || 0),
      lowApprovalSignals: Array.isArray(summary.lowApprovalSignals) ? summary.lowApprovalSignals : [],
      highApprovalSignals: Array.isArray(summary.highApprovalSignals) ? summary.highApprovalSignals : [],
      topPatterns: Array.isArray(summary.topPatterns) ? summary.topPatterns : [],
      thresholdSnapshots: Array.isArray(summary.thresholdSnapshots) ? summary.thresholdSnapshots : [],
      scopeAttribution: Array.isArray(summary.scopeAttribution) ? summary.scopeAttribution : [],
      sourceAttribution: Array.isArray(summary.sourceAttribution) ? summary.sourceAttribution : [],
    }

    aiRecentLogs.value = aiOverview?.recentLogs || []
    recentMonitors.value = payload.recentMonitors || []
    providerSummary.value = Array.isArray(payload.providerSummary) ? payload.providerSummary : []
  } catch (e) {
    error.value = e?.error || e?.message || '加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.page { display: flex; flex-direction: column; gap: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: center; }
.btn { padding: 6px 12px; border: 1px solid #ccc; background: #fff; border-radius: 6px; cursor: pointer; }
.cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.card { background: #fff; border: 1px solid #eee; border-radius: 8px; padding: 12px; }
.ai-cards { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.ai-card.warning { border-color: #f3d19e; background: #fff9f0; }
.ai-card.danger { border-color: #f5c2c7; background: #fff7f7; }
.label { color: #666; font-size: 12px; }
.value { font-size: 24px; font-weight: 600; margin-top: 8px; }
.value-note { margin-top: 6px; font-size: 12px; color: #999; }
.value.small { font-size: 14px; font-weight: 500; }
.panel { background: #fff; border: 1px solid #eee; border-radius: 8px; padding: 12px; }
.panel-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.subgrid { display: grid; gap: 12px; margin-top: 16px; }
.subgrid.two-cols { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.subpanel { margin-top: 16px; }
.subpanel-title { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
.threshold-group { display:flex; flex-direction:column; gap:6px; margin-bottom:12px; }
.threshold-group-title { font-size:12px; color:#666; font-weight:600; }
.threshold-row { display:flex; justify-content:space-between; gap:12px; padding:6px 0; border-bottom:1px dashed #ebeef5; font-size:12px; color:#606266; }
.table { width: 100%; border-collapse: collapse; }
.table th, .table td { border-bottom: 1px solid #f1f1f1; padding: 8px; text-align: left; font-size: 13px; }
.compact-table th, .compact-table td { font-size: 12px; }
.empty { text-align: center; color: #999; }
.error { color: #d93025; }
@media (max-width: 1024px) {
  .cards, .ai-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

/* v2 M5 集团拆分采集健康列 */
.health-cell { line-height: 1.5; }
.health-rate { display: inline-block; font-weight: 600; margin-right: 6px; padding: 1px 8px; border-radius: 10px; font-size: 12px; }
.health-rate.ok { background: #f0f9eb; color: #67c23a; }
.health-rate.warn { background: #fdf6ec; color: #e6a23c; }
.health-rate.bad { background: #fef0f0; color: #f56c6c; }
.health-rate.muted { background: #f4f4f5; color: #909399; }
.health-sub { display: block; font-size: 11px; color: #909399; }
.health-sub.err { color: #c0c4cc; }
</style>
