<template>
  <div class="page">
    <!-- 卡片1：酒店基础信息（单行） -->
    <div class="card section-card">
      <div class="title">酒店详情</div>
      <div class="hotel-name">{{ detail.hotel.hotelName || hotelName || hotelId }}</div>
      <div class="hotel-meta-line">
        <span>{{ providerLabel(detail.hotel.providerId) }}</span>
        <span v-if="detail.hotel.city">{{ detail.hotel.city }}</span>
        <span v-if="detail.hotel.brand">{{ detail.hotel.brand }}</span>
        <span v-if="detail.hotel.providerHotelId">ID {{ detail.hotel.providerHotelId }}</span>
      </div>
      <div v-if="detail.hotel.address" class="hotel-address">{{ detail.hotel.address }}</div>
      <div class="top-row">
        <van-tag type="primary">房量 {{ detail.hotel.roomCount ?? '-' }}</van-tag>
        <van-tag type="warning">装修 {{ detail.hotel.renovationTime || '-' }}</van-tag>
        <div class="spacer" />
        <van-button type="danger" size="mini" @click="remove" :loading="loading">移除监控</van-button>
      </div>
    </div>

    <!-- 卡片2：时间筛选（单行） -->
    <div class="card section-card">
      <div class="title">时间筛选</div>
      <div class="filter-row">
        <van-button size="small" :type="scope==='today' ? 'primary' : 'default'" @click="changeScope('today')">今天</van-button>
        <van-button size="small" :type="scope==='yesterday' ? 'primary' : 'default'" @click="changeScope('yesterday')">昨天</van-button>
        <van-button size="small" :type="scope==='7d' ? 'primary' : 'default'" @click="changeScope('7d')">近7天</van-button>
        <van-button size="small" :type="scope==='future7d' ? 'primary' : 'default'" @click="changeScope('future7d')">未来7天</van-button>
        <div class="spacer" />
        <van-button type="primary" size="small" @click="rescrapeNow" :loading="scraping">立即采集</van-button>
      </div>

      <!-- 采集任务状态条 -->
      <div v-if="showJobStatusBar" class="job-status-bar" :class="'job-' + latestJob.status">
        <span class="job-dot" />
        <span class="job-label">{{ jobStatusLabel }}</span>
        <span v-if="latestJob.durationMs" class="job-dur">{{ (latestJob.durationMs / 1000).toFixed(1) }}s</span>
        <span v-if="jobErrorSummary" class="job-err">{{ jobErrorSummary }}</span>
        <span v-if="latestJob.status === 'success' && latestJob.scrapeRecordId" class="job-time">记录 {{ String(latestJob.scrapeRecordId).slice(-6) }}</span>
        <span class="job-time">{{ formatSlot(latestJob.queuedAt) }}</span>
      </div>

      <!-- 时间点选择（美化成横向时段按钮） -->
      <div v-if="scope === 'today' || scope === 'yesterday'" class="slot-wrap">
        <div class="slot-title">时间点</div>
        <div class="slot-chips">
          <van-button
            v-for="s in detail.slots"
            :key="s"
            round
            size="mini"
            :type="slot===s ? 'primary' : 'default'"
            @click="onPickSlot(s)"
          >
            {{ formatSlotShort(s) }}
          </van-button>
          <span v-if="!detail.slots.length" class="slot-empty">暂无时间点</span>
        </div>
      </div>
    </div>

    <!-- 卡片3：房型列表 -->
    <div class="card section-card">
      <div class="title">房型列表</div>
      <div class="hint-text">
        {{ scope === '7d' || scope === 'future7d'
          ? '近/未来 7 天展示均价与趋势'
          : (canSeeStock ? '当前时间点展示价格与库存' : '当前套餐不含库存字段（升级套餐可查看）') }}
      </div>

      <div v-if="scope === 'future7d' && detail.futurePrices?.length" class="future-grid">
        <div class="future-head">未来7天价格与库存概览（按天）</div>
        <div class="future-row" v-for="d in detail.futurePrices" :key="d.date">
          <span>{{ d.date }}</span>
          <span>低 ¥{{ d.minPrice || '-' }}</span>
          <span>均 ¥{{ d.avgPrice || '-' }}</span>
          <span>高 ¥{{ d.maxPrice || '-' }}</span>
          <span>可售 {{ d.totalAvailableRooms ?? '-' }}</span>
        </div>
      </div>

      <van-skeleton v-if="loading" title :row="4" />
      <van-empty v-else-if="roomRows.length===0" description="当前筛选下暂无房型数据" />
      <van-cell-group v-else>
        <van-cell v-for="(row, idx) in roomRows" :key="idx" :title="row.name">
          <template #label>
            <div class="trend-row">
              <svg width="92" height="26" viewBox="0 0 92 26" style="display:block;">
                <polyline
                  :points="sparkline(row.trend)"
                  fill="none"
                  stroke="#1989fa"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span class="trend-text">趋势</span>
            </div>
          </template>
          <template #value>
            <div style="text-align:right;">
              <div class="price-text">¥{{ row.displayPrice }}</div>
              <div v-if="scope === '7d'" class="avg-text">近7天平均价</div>
              <div v-else-if="scope === 'future7d'" class="avg-text">未来7天平均价</div>
              <div v-else-if="canSeeStock" class="stock-text">库存：{{ row.stock ?? '-' }} · {{ row.status || '-' }}</div>
              <div v-else class="avg-text">库存权限未开放</div>
            </div>
          </template>
        </van-cell>
      </van-cell-group>
    </div>

    <!-- 卡片4：AI建议 -->
    <div class="card section-card">
      <div class="title">
        {{ (scope === 'today' || scope === 'yesterday') ? 'AI建议（时间点）' : 'AI建议（时间段）' }}
      </div>

      <template v-if="scope === 'today' || scope === 'yesterday'">
        <van-empty v-if="!detail.pointAdvice.summary" description="暂无时间点建议" />
        <div v-else class="advice-text">
          <div class="advice-meta">
            <span>生成时间：{{ formatAdviceTime(detail.pointAdvice.generatedAt) }}</span>
            <span>样本数：{{ detail.pointAdvice.sampleCount ?? '-' }}</span>
            <span v-if="detail.pointAdvice.llmMeta?.used">LLM：{{ detail.pointAdvice.llmMeta?.model || '-' }}</span>
            <span v-else-if="detail.pointAdvice.llmMeta">LLM：规则回退</span>
          </div>
          <div class="feedback-panel">
            <div class="feedback-actions">
              <van-button size="small" :type="detail.feedback?.mine?.feedback === 'like' ? 'success' : 'default'" @click="submitPointFeedback('like')">👍 认可</van-button>
              <van-button size="small" :type="detail.feedback?.mine?.feedback === 'dislike' ? 'danger' : 'default'" @click="submitPointFeedback('dislike')">👎 不认可</van-button>
              <van-button size="small" plain @click="clearPointFeedback" :disabled="!detail.feedback?.mine">撤销</van-button>
            </div>
            <van-field
              v-model="feedbackNote"
              rows="2"
              autosize
              type="textarea"
              maxlength="300"
              show-word-limit
              placeholder="补一句原因，比如：这个时段活动流量进来，AI 低估了转化。"
            />
            <div class="feedback-meta">
              <span>当前：{{ detail.feedback?.mine?.feedback === 'like' ? '你已认可' : detail.feedback?.mine?.feedback === 'dislike' ? '你标记为不认可' : '未反馈' }}</span>
              <span>全站：{{ detail.feedback?.summary?.like || 0 }} 认可 / {{ detail.feedback?.summary?.dislike || 0 }} 不认可</span>
            </div>
          </div>
          <div class="advice-basis" v-if="detail.pointAdvice.basis">
            数据依据：
            <span v-if="detail.pointAdvice.basis.volatility!=null">波动率 {{ detail.pointAdvice.basis.volatility }}%</span>
            <span v-if="detail.pointAdvice.basis.roomSpread!=null">房型价差 {{ detail.pointAdvice.basis.roomSpread }}%</span>
            <span v-if="detail.pointAdvice.basis.tightRate!=null">库存紧张占比 {{ detail.pointAdvice.basis.tightRate }}%</span>
            <span v-if="detail.pointAdvice.basis.soldOutAvg!=null">售罄率 {{ detail.pointAdvice.basis.soldOutAvg }}%</span>
            <span v-if="detail.pointAdvice.basis.nearbyAvg!=null">竞争圈均价 ¥{{ detail.pointAdvice.basis.nearbyAvg }}</span>
            <span v-if="detail.pointAdvice.basis.gapVsNearby!=null">价差 {{ detail.pointAdvice.basis.gapVsNearby }}%</span>
          </div>
          <div><b>总结：</b>{{ detail.pointAdvice.summary }}</div>
          <div><b>价格趋势：</b>{{ detail.pointAdvice.trend }}</div>
          <div><b>库存判断：</b>{{ detail.pointAdvice.inventory }}</div>
          <div><b>建议动作：</b>{{ detail.pointAdvice.action }}</div>
          <div v-if="detail.pointAdvice.actionData" class="action-data">
            <span>方向：{{ detail.pointAdvice.actionData.direction || '-' }}</span>
            <span>建议调价：{{ detail.pointAdvice.actionData.adjustPercent ?? '-' }}%</span>
            <span>库存动作：{{ detail.pointAdvice.actionData.inventoryAction || '-' }}</span>
          </div>
          <div v-if="detail.pointAdvice.sections?.basis?.length" class="advice-block">
            <div class="advice-block-title">结构化依据</div>
            <div class="advice-chip-list">
              <span v-for="(item, idx) in detail.pointAdvice.sections.basis" :key="idx" class="basis-chip">{{ item }}</span>
            </div>
          </div>
          <div v-if="detail.pointAdvice.sections?.actions?.length" class="advice-block">
            <div class="advice-block-title">结构化动作</div>
            <div v-for="(item, idx) in detail.pointAdvice.sections.actions" :key="idx" class="mini-action-card">
              <div class="mini-action-title">{{ item.title }}</div>
              <div class="mini-action-desc">{{ item.desc }}</div>
            </div>
          </div>
          <div v-if="detail.pointAdvice.feedbackMeta?.highSignals?.length || detail.pointAdvice.feedbackMeta?.lowSignals?.length || detail.pointAdvice.dynamicThresholds" class="advice-block">
            <div class="advice-block-title">反馈反哺</div>
            <div class="feedback-mini-line" v-if="detail.pointAdvice.feedbackMeta?.highSignals?.length">高命中：{{ detail.pointAdvice.feedbackMeta.highSignals.map((x:any) => `${x.signal} ${x.approvalRate}%`).join(' / ') }}</div>
            <div class="feedback-mini-line" v-if="detail.pointAdvice.feedbackMeta?.lowSignals?.length">易误判：{{ detail.pointAdvice.feedbackMeta.lowSignals.map((x:any) => `${x.signal} ${x.approvalRate}%`).join(' / ') }}</div>
            <div class="threshold-list" v-if="detail.pointAdvice.dynamicThresholds">
              <span class="threshold-chip" v-for="(value, key) in detail.pointAdvice.dynamicThresholds" :key="String(key)">{{ key }} {{ value }}</span>
            </div>
          </div>
          <div v-if="detail.pointAdvice.sections?.risks?.length" class="advice-block">
            <div class="advice-block-title">风险提醒</div>
            <div class="advice-chip-list">
              <span v-for="(item, idx) in detail.pointAdvice.sections.risks" :key="idx" class="risk-chip">{{ item }}</span>
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <van-empty v-if="!detail.rangeAdvice.summary" description="暂无时间段建议" />
        <div v-else class="advice-text">
          <div class="advice-meta">
            <span>生成时间：{{ formatAdviceTime(detail.rangeAdvice.generatedAt) }}</span>
            <span v-if="detail.rangeAdvice.llmMeta?.used">LLM：{{ detail.rangeAdvice.llmMeta?.model || '-' }}</span>
            <span v-else-if="detail.rangeAdvice.llmMeta">LLM：规则回退</span>
          </div>
          <div class="advice-basis" v-if="detail.rangeAdvice.basis">
            数据依据：
            <span v-if="detail.rangeAdvice.basis.volatility!=null">波动率 {{ detail.rangeAdvice.basis.volatility }}%</span>
            <span v-if="detail.rangeAdvice.basis.weekendPremium!=null">周末溢价 {{ detail.rangeAdvice.basis.weekendPremium }}%</span>
            <span v-if="detail.rangeAdvice.basis.futureStockAvg!=null">未来日均可售 {{ detail.rangeAdvice.basis.futureStockAvg }}</span>
            <span v-if="detail.rangeAdvice.basis.futureSoldOutAvg!=null">未来售罄率 {{ detail.rangeAdvice.basis.futureSoldOutAvg }}%</span>
            <span v-if="detail.rangeAdvice.basis.nearbyAvg!=null">竞争圈均价 ¥{{ detail.rangeAdvice.basis.nearbyAvg }}</span>
          </div>
          <div><b>总结：</b>{{ detail.rangeAdvice.summary }}</div>
          <div><b>价格趋势：</b>{{ detail.rangeAdvice.trend }}</div>
          <div><b>库存判断：</b>{{ detail.rangeAdvice.inventory }}</div>
          <div><b>建议动作：</b>{{ detail.rangeAdvice.action }}</div>
          <div v-if="detail.rangeAdvice.actionData" class="action-data">
            <span>方向：{{ detail.rangeAdvice.actionData.direction || '-' }}</span>
            <span>建议调价：{{ detail.rangeAdvice.actionData.adjustPercent ?? '-' }}%</span>
            <span>库存动作：{{ detail.rangeAdvice.actionData.inventoryAction || '-' }}</span>
          </div>
          <div v-if="detail.rangeAdvice.feedbackMeta?.highSignals?.length || detail.rangeAdvice.feedbackMeta?.lowSignals?.length || detail.rangeAdvice.dynamicThresholds" class="advice-block">
            <div class="advice-block-title">反馈反哺</div>
            <div class="feedback-mini-line" v-if="detail.rangeAdvice.feedbackMeta?.highSignals?.length">高命中：{{ detail.rangeAdvice.feedbackMeta.highSignals.map((x:any) => `${x.signal} ${x.approvalRate}%`).join(' / ') }}</div>
            <div class="feedback-mini-line" v-if="detail.rangeAdvice.feedbackMeta?.lowSignals?.length">易误判：{{ detail.rangeAdvice.feedbackMeta.lowSignals.map((x:any) => `${x.signal} ${x.approvalRate}%`).join(' / ') }}</div>
            <div class="threshold-list" v-if="detail.rangeAdvice.dynamicThresholds">
              <span class="threshold-chip" v-for="(value, key) in detail.rangeAdvice.dynamicThresholds" :key="String(key)">{{ key }} {{ value }}</span>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- 卡片5：竞争圈酒店（仅时间点视图显示） -->
    <div v-if="scope === 'today' || scope === 'yesterday'" class="card section-card">
      <div class="title">竞争圈酒店</div>
      <van-empty v-if="!detail.nearby.length" description="暂无竞争圈酒店数据" />
      <van-cell-group v-else>
        <van-cell v-for="(n, idx) in detail.nearby" :key="idx" :title="n.name || n.hotelId">
          <template #label>
            <span class="muted-text">{{ providerLabel(n.providerId) }} · 距离 {{ formatDistance(n.distance) }}</span>
          </template>
          <template #value>
            <span class="price-text">最低价 ¥{{ n.minPrice ?? '-' }}</span>
          </template>
        </van-cell>
      </van-cell-group>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showConfirmDialog, showToast } from 'vant'
import { getMonitorDetail, triggerRefresh, getLatestJob, saveMonitorDetailFeedback, clearMonitorDetailFeedback } from '../services/monitor'
import { removeMonitor } from '../services/hotels'

type ScopeType = 'today' | 'yesterday' | '7d' | 'future7d'

const route = useRoute()
const router = useRouter()
const hotelId = route.params.id as string
const hotelName = (route.query.name as string) || ''

const loading = ref(false)
const scraping = ref(false)
const feedbackSaving = ref(false)
const feedbackNote = ref('')
const providerLabel = (providerId?: string) => (providerId === 'huazhu' ? '华住' : '锦江')
const latestJob = ref<any>(null)
let latestJobTimer: any = null
const scope = ref<ScopeType>('today')
const slot = ref('')
const recordId = ref('')

const detail = reactive<any>({
  hotel: {
    providerId: 'jinjiang',
    providerHotelId: '',
    hotelName: '',
    city: '',
    brand: '',
    address: '',
    roomCount: null,
    renovationTime: '',
  },
  latestRooms: [],
  roomTrends: [],
  futurePrices: [],
  pointAdvice: { summary: '', trend: '', inventory: '', action: '', generatedAt: null, llmMeta: null },
  rangeAdvice: { summary: '', trend: '', inventory: '', action: '', generatedAt: null, llmMeta: null },
  nearby: [],
  slots: [],
  feedback: { mine: null, summary: { like: 0, dislike: 0, total: 0 } },
  entitlement: { stockFieldVisible: true },
})

function formatDistance(distance: any) {
  const n = Number(distance)
  if (!Number.isFinite(n)) return '-'
  return n >= 1000 ? `${(n / 1000).toFixed(1)}km` : `${Math.round(n)}m`
}

const canSeeStock = computed(() => detail.entitlement?.stockFieldVisible !== false)
const showJobStatusBar = computed(() => {
  const slots = Array.isArray(detail.slots) ? detail.slots : []
  const latestSlot = slots[0] || ''
  return Boolean(
    latestJob.value
    && scope.value === 'today'
    && (!slot.value || slot.value === latestSlot)
  )
})

const jobStatusLabel = computed(() => {
  const status = latestJob.value?.status
  const layer = latestJob.value?.errorLayer
  if (status === 'queued') return '采集排队中'
  if (status === 'running') return '采集中'
  if (status === 'success') return '采集成功'
  if (status === 'failed') {
    if (layer === 'API') return '采集失败（API层）'
    if (layer === 'URL_BROWSER') return '采集失败（URL兜底层）'
    if (layer === 'BROWSER') return '采集失败（浏览器层）'
    if (layer === 'TIMEOUT') return '采集失败（超时）'
    return '采集失败'
  }
  return ''
})

const jobErrorSummary = computed(() => {
  const job = latestJob.value || {}
  if (!job?.errorMessage) return ''
  const parts = []
  if (job.errorCode) parts.push(job.errorCode)
  if (job.errorLayer) parts.push(job.errorLayer)
  parts.push(job.errorMessage)
  return parts.join(' · ')
})

const trendMap = computed(() => {
  const m = new Map<string, any[]>()
  if (scope.value === 'future7d') {
    for (const day of detail.futurePrices || []) {
      for (const r of day.rooms || []) {
        const key = r.name || '未命名房型'
        if (!m.has(key)) m.set(key, [])
        m.get(key)!.push({ date: day.date, price: r.minPrice })
      }
    }
    return m
  }

  for (const t of detail.roomTrends || []) {
    m.set(t.name, Array.isArray(t.points) ? t.points : [])
  }
  return m
})

const roomRows = computed(() => {
  const rows = Array.isArray(detail.latestRooms) ? detail.latestRooms : []
  const mapped = rows.map((r: any) => {
    const trend = trendMap.value.get(r.name || '未命名房型') || []
    const prices = trend.map((p: any) => Number(p.price)).filter((v: number) => Number.isFinite(v) && v > 0)
    const avg7d = prices.length ? Math.round(prices.reduce((a: number, b: number) => a + b, 0) / prices.length) : null
    const current = Number(r.minPrice)
    return {
      name: r.name || '未命名房型',
      trend,
      stock: r.stock,
      status: r.status,
      displayPrice: scope.value === '7d' || scope.value === 'future7d'
        ? (avg7d ?? '-')
        : (Number.isFinite(current) && current > 0 ? current : (avg7d ?? '-')),
    }
  })
  // 按价格从低到高排序
  return mapped.sort((a, b) => {
    const priceA = typeof a.displayPrice === 'number' ? a.displayPrice : 0
    const priceB = typeof b.displayPrice === 'number' ? b.displayPrice : 0
    return priceA - priceB
  })
})

function formatSlot(iso: string) {
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return iso
  }
}

function formatSlotShort(iso: string) {
  const full = formatSlot(iso)
  const m = full.match(/(\d{1,2}:\d{2})(:\d{2})?$/)
  return m ? m[1] : full
}

function formatAdviceTime(v: string) {
  if (!v) return '-'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('zh-CN', { hour12: false })
}

function sparkline(points: any[]) {
  const prices = points.map((p: any) => Number(p.price)).filter((v: number) => Number.isFinite(v) && v > 0)
  const w = 92
  const h = 26
  if (!prices.length) return `1,${h - 2} ${w - 1},${h - 2}`
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const span = max - min || 1
  return prices.map((v: number, i: number) => {
    const x = prices.length === 1 ? w / 2 : (i * (w - 4)) / (prices.length - 1) + 2
    const y = h - 3 - ((v - min) / span) * (h - 8)
    return `${x},${y}`
  }).join(' ')
}

async function loadLatestJob() {
  try {
    latestJob.value = await getLatestJob(hotelId)
  } catch {
    latestJob.value = null
  }
}

function startJobPolling() {
  if (latestJobTimer) clearInterval(latestJobTimer)
  latestJobTimer = setInterval(async () => {
    await loadLatestJob()
    const s = latestJob.value?.status
    if (s && s !== 'queued' && s !== 'running' && latestJobTimer) {
      clearInterval(latestJobTimer)
      latestJobTimer = null
      if (s === 'success') await loadDetail()
    }
  }, 3000)
}

async function loadDetail() {
  loading.value = true
  try {
    const data = await getMonitorDetail(hotelId, scope.value as any, slot.value || undefined, recordId.value || undefined)
    detail.hotel = data.hotel || detail.hotel
    detail.latestRooms = data.latestRooms || []
    detail.roomTrends = data.roomTrends || []
    detail.futurePrices = data.futurePrices || []
    detail.pointAdvice = data.pointAdvice || { summary: '', trend: '', inventory: '', action: '', generatedAt: null, llmMeta: null }
    detail.rangeAdvice = data.rangeAdvice || { summary: '', trend: '', inventory: '', action: '', generatedAt: null, llmMeta: null }
    detail.nearby = data.nearby || []
    detail.slots = data.slots || []
    detail.feedback = data.feedback || { mine: null, summary: { like: 0, dislike: 0, total: 0 } }
    detail.entitlement = data.entitlement || { stockFieldVisible: true }
    feedbackNote.value = data.feedback?.mine?.note || ''

    if (scope.value === 'today' || scope.value === 'yesterday') {
      slot.value = data.selectedSlot || detail.slots?.[0] || ''
      recordId.value = data.selectedRecordId || recordId.value || ''
    } else {
      slot.value = ''
      recordId.value = data.selectedRecordId || ''
    }

    await loadLatestJob()
  } catch (e: any) {
    const message = e.message || '加载失败'
    showToast(message)
    if (message === '监控酒店不存在' || message === '我的酒店不存在') {
      router.replace('/monitors')
    }
  } finally {
    loading.value = false
  }
}

async function changeScope(s: ScopeType) {
  scope.value = s
  slot.value = ''
  if (s !== 'today' && s !== 'yesterday') recordId.value = ''
  await loadDetail()
}

async function onPickSlot(s: string) {
  if (!s || s === slot.value) return
  slot.value = s
  recordId.value = ''
  await loadDetail()
}

async function submitPointFeedback(kind: 'like' | 'dislike') {
  if (feedbackSaving.value || !(scope.value === 'today' || scope.value === 'yesterday')) return
  feedbackSaving.value = true
  try {
    const res = await saveMonitorDetailFeedback(hotelId, {
      scope: scope.value,
      feedback: kind,
      note: feedbackNote.value,
    })
    detail.feedback = res?.feedback || { mine: null, summary: { like: 0, dislike: 0, total: 0 } }
    showToast(kind === 'like' ? '已记录为认可' : '已记录为不认可')
  } catch (e: any) {
    showToast(e.message || '提交反馈失败')
  } finally {
    feedbackSaving.value = false
  }
}

async function clearPointFeedback() {
  if (feedbackSaving.value || !detail.feedback?.mine || !(scope.value === 'today' || scope.value === 'yesterday')) return
  feedbackSaving.value = true
  try {
    const res = await clearMonitorDetailFeedback(hotelId, scope.value)
    detail.feedback = res?.feedback || { mine: null, summary: { like: 0, dislike: 0, total: 0 } }
    feedbackNote.value = ''
    showToast('已撤销反馈')
  } catch (e: any) {
    showToast(e.message || '撤销反馈失败')
  } finally {
    feedbackSaving.value = false
  }
}

async function rescrapeNow() {
  scraping.value = true
  try {
    const res = await triggerRefresh(hotelId)
    await loadLatestJob()
    startJobPolling()
    showToast(res.message || '已触发立即采集')
  } catch (e: any) {
    showToast(e.message || '触发失败')
  } finally {
    scraping.value = false
  }
}

async function remove() {
  try {
    await showConfirmDialog({ title: '确认移除', message: '移除后将不再监控该酒店' })
  } catch {
    return
  }
  try {
    await removeMonitor(hotelId)
    showToast('已移除')
    router.push('/monitors')
  } catch (e: any) {
    showToast(e.message || '移除失败')
  }
}

onMounted(async () => {
  const qs = String(route.query.scope || '')
  if (['today', 'yesterday', '7d', 'future7d'].includes(qs)) {
    scope.value = qs as ScopeType
  }
  const qslot = String(route.query.slot || '')
  if (qslot) slot.value = qslot
  const qrecordId = String(route.query.recordId || '')
  if (qrecordId) recordId.value = qrecordId

  await loadDetail()
  const s = latestJob.value?.status
  if (s === 'queued' || s === 'running') startJobPolling()
})
</script>

<style scoped>
.section-card { margin-bottom: 12px; }
.hotel-name { color: #333; font-weight: 600; margin-bottom: 8px; font-size: 16px; }
.hotel-meta-line { display: flex; gap: 8px; flex-wrap: wrap; font-size: 12px; color: #666; margin-bottom: 6px; }
.hotel-address { font-size: 12px; color: #999; line-height: 1.5; margin-bottom: 8px; }
.top-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.filter-row { display: flex; gap: 6px; align-items: center; flex-wrap: nowrap; overflow-x: auto; padding-bottom: 2px; }
.spacer { flex: 1; }
.slot-wrap { margin-top: 8px; }
.job-status-bar { margin-top: 10px; padding: 8px 10px; border-radius: 8px; font-size: 12px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: #f7f8fa; color: #666; }
.job-dot { width: 8px; height: 8px; border-radius: 50%; background: #969799; display: inline-block; }
.job-queued { background: #fff7e8; color: #ad6800; }
.job-queued .job-dot { background: #fa8c16; }
.job-running { background: #e6f7ff; color: #096dd9; }
.job-running .job-dot { background: #1677ff; }
.job-success { background: #f6ffed; color: #389e0d; }
.job-success .job-dot { background: #52c41a; }
.job-failed { background: #fff1f0; color: #cf1322; }
.job-failed .job-dot { background: #ff4d4f; }
.job-label { font-weight: 600; }
.job-dur, .job-time { color: inherit; opacity: .88; }
.job-err { flex: 1; min-width: 120px; }
.slot-title { font-size: 12px; color: #999; margin-bottom: 6px; }
.slot-chips { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
.slot-empty { font-size: 12px; color: #999; }
.hint-text { font-size: 12px; color: #999; margin-top: 2px; margin-bottom: 8px; }
.future-grid { margin-bottom: 10px; }
.future-head { font-size: 12px; color: #666; margin-bottom: 6px; }
.future-row { display: grid; grid-template-columns: 1.3fr 1fr 1fr 1fr 1fr; gap: 6px; font-size: 12px; padding: 6px 0; border-bottom: 1px dashed #f0f0f0; }
.trend-row { display: flex; align-items: center; gap: 6px; }
.trend-text { font-size: 12px; color: #999; }
.price-text { font-weight: 600; }
.stock-text, .avg-text, .muted-text { font-size: 12px; color: #999; }
.advice-text { font-size: 13px; line-height: 1.75; display: grid; gap: 6px; }
.advice-meta { font-size: 12px; color: #999; display: flex; gap: 12px; flex-wrap: wrap; }
.feedback-panel { padding: 10px; border-radius: 10px; background: #f7f8fa; margin-top: 4px; }
.feedback-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.feedback-meta { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 8px; font-size: 12px; color: #666; }
.advice-basis { font-size: 12px; color: #666; display: flex; gap: 10px; flex-wrap: wrap; }
.action-data { font-size: 12px; color: #666; display: flex; gap: 10px; flex-wrap: wrap; }
.advice-block { margin-top: 8px; }
.advice-block-title { font-size: 12px; color: #666; font-weight: 600; margin-bottom: 6px; }
.advice-chip-list { display: flex; gap: 8px; flex-wrap: wrap; }
.basis-chip, .risk-chip { display: inline-flex; align-items: center; padding: 4px 8px; border-radius: 999px; font-size: 12px; line-height: 1.4; }
.basis-chip { background: #f5f6f7; color: #666; }
.risk-chip { background: #fff1f0; color: #cf1322; }
.feedback-mini-line { font-size: 12px; color: #666; margin-bottom: 6px; }
.threshold-list { display: flex; gap: 8px; flex-wrap: wrap; }
.threshold-chip { display: inline-flex; align-items: center; padding: 4px 8px; border-radius: 999px; background: #f5f6f7; color: #555; font-size: 12px; }
.mini-action-card { padding: 8px 10px; border-radius: 10px; background: #f7fbff; border: 1px solid #e8f3ff; margin-bottom: 6px; }
.mini-action-card:last-child { margin-bottom: 0; }
.mini-action-title { font-size: 13px; font-weight: 600; color: #1f2329; }
.mini-action-desc { font-size: 12px; line-height: 1.7; color: #666; margin-top: 4px; }
</style>
