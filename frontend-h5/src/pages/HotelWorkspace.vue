<template>
  <div class="page">
    <!-- 主数据加载失败：显式重试 -->
    <div v-if="!loading && loadError" class="card">
      <div class="claim-title">我的酒店加载失败</div>
      <div class="claim-sub">{{ loadError }}</div>
      <van-button type="primary" block @click="load">重新加载</van-button>
    </div>

    <!-- 未认领 → 引导 -->
    <template v-else-if="!loading && !claimedHotels.length">
      <div class="card">
        <div class="claim-title">还没有添加酒店</div>
        <div class="claim-sub">添加酒店后，这里会展示你的酒店价格、历史走势与竞争圈速览。</div>
        <van-button type="primary" block @click="router.push('/search')">添加我的酒店</van-button>
      </div>
    </template>

    <template v-else>
      <!-- 顶部：酒店卡片 + 多店切换器 -->
      <div class="card header-card">
        <HotelHeaderCard
          :hotel-name="currentHotel?.name || '我的酒店'"
          :hotel-meta="hotelMeta(currentHotel)"
          :min-price="currentPrice"
          :trend-pct="currentTrendPct"
          :fresh-text="freshText"
          :multi-hotel="claimedHotels.length > 1"
          @switch="showPicker = true"
        />
      </div>

      <van-tabs v-model:active="activeTab" class="workspace-tabs" sticky>
        <!-- Tab1 概览：本店紧凑房型列表 + 竞争圈速览 -->
        <van-tab title="概览">
          <div class="tab-body">
            <div class="card">
              <div class="section-head-row">
                <div class="section-title">本店房型与价格</div>
                <div class="quick-actions">
                  <span class="fresh-hint">{{ freshText }}</span>
                  <van-button size="mini" plain type="primary" :loading="scraping" @click="rescrapeNow">立即采集</van-button>
                </div>
              </div>
              <div v-if="loading" class="section-body"><van-skeleton title :row="3" /></div>
              <van-empty v-else-if="!roomRows.length" description="当前暂无房型数据，请等待采集完成" />
              <div v-else class="compact-room-list">
                <div v-for="row in roomRows" :key="row.name" class="compact-room-row">
                  <div class="room-left">
                    <span class="room-name">{{ row.name }}</span>
                  </div>
                  <div class="room-mid">
                    <svg width="64" height="18" viewBox="0 0 92 26" class="mini-spark">
                      <polyline :points="sparkline(row.trend)" fill="none" stroke="#1989fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </div>
                  <div class="room-right">
                    <span class="price-text">¥{{ row.minPrice ?? '-' }}</span>
                    <span v-if="canSeeStock" class="stock-tag" :class="{ soldout: row.stock === 0 }">
                      {{ row.stock === 0 ? '售罄' : `余${row.stock ?? '-'}` }}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <!-- 竞争圈速览（复用 CompetitorStrip，点击进入竞争圈模块） -->
            <div class="card">
              <CompetitorStrip
                :competitors="currentNearby"
                :my-price="currentPrice"
                @manage="router.push('/circle')"
              />
            </div>
          </div>
        </van-tab>

        <!-- Tab2 历史：走势图 + 采集明细 -->
        <van-tab title="历史">
          <div class="tab-body">
            <div class="card">
              <div class="section-title" style="margin-bottom: 8px;">价格走势（近 7 天）</div>
              <div v-if="historyLoading" class="section-body"><van-skeleton title :row="4" /></div>
              <HistoryTrend v-else :records="historyRecords" />
            </div>
            <div class="card">
              <div class="section-title" style="margin-bottom: 8px;">采集明细</div>
              <div v-if="historyLoading" class="section-body"><van-skeleton title :row="4" /></div>
              <van-empty v-else-if="!historyRecords.length" description="暂无历史采集记录" />
              <div v-else class="compact-history-list">
                <div v-for="r in historyRecords" :key="r._id || r.date" class="compact-history-row">
                  <span class="hist-date">{{ r.date }}</span>
                  <span class="hist-meta">
                    <template v-if="r.soldOutRate != null">售罄率 {{ r.soldOutRate }}%</template>
                    <template v-else>已采集</template>
                  </span>
                  <span class="price-text">¥{{ r.minPrice || '-' }}</span>
                </div>
              </div>
            </div>
          </div>
        </van-tab>
      </van-tabs>

      <!-- 多店选择弹层：复用 P4 底部弹层选择器范式 -->
      <van-popup v-model:show="showPicker" position="bottom" round teleport="body" :style="{ maxHeight: '64%' }">
        <div class="hotel-picker">
          <div class="picker-head">
            <div class="picker-title">选择我的酒店</div>
            <button class="picker-close" type="button" @click="showPicker = false">关闭</button>
          </div>
          <button
            v-for="hotel in claimedHotels"
            :key="hotel.hotelId"
            type="button"
            class="picker-row"
            :class="{ selected: String(hotel.hotelId) === currentHotelId }"
            @click="selectHotel(String(hotel.hotelId))"
          >
            <span class="picker-copy">
              <span class="picker-name">{{ hotel.name }}</span>
              <span v-if="hotelMeta(hotel)" class="picker-meta">{{ hotelMeta(hotel) }}</span>
            </span>
            <span v-if="String(hotel.hotelId) === currentHotelId" class="picker-check">✓</span>
          </button>
        </div>
      </van-popup>
    </template>

    <!-- 加载骨架 -->
    <van-skeleton v-if="loading" title :row="6" style="margin: 12px" />
  </div>
</template>

<script setup lang="ts">
// 我的酒店页：MonitorList + HotelDetail 合并瘦身（两 Tab：概览/历史）
// 数据获取：与 Home.vue 相同的接口与竞态防护范式
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { getMonitorList } from '../services/hotels'
import { getMonitorDetail, getMonitorStatus, getHistory, triggerRefresh, getLatestJob } from '../services/monitor'
import { currentHotelId as globalHotelId, setCurrentHotelId } from '../store/hotelContext'
import HotelHeaderCard from '../components/HotelHeaderCard.vue'
import HistoryTrend from '../components/HistoryTrend.vue'
import CompetitorStrip from '../components/CompetitorStrip.vue'

const route = useRoute()
const router = useRouter()

const loading = ref(true)
const loadError = ref('')
const scraping = ref(false)
const claimedHotels = ref<any[]>([])
const monitorStatuses = ref<any[]>([])
const currentHotelId = ref('')
const showPicker = ref(false)
const activeTab = ref(0)

// 当前酒店详情（today：latestRooms + nearby + entitlement）
const currentDetail = ref<any>(null)
let detailRequestSeq = 0

// 历史 Tab 数据（getHistory 近 7 天记录，按需懒加载）
const historyRecords = ref<any[]>([])
const historyLoading = ref(false)
let historyLoadedHotelId = ''
let historyRequestSeq = 0

const currentHotel = computed(() => (
  claimedHotels.value.find((h) => String(h.hotelId) === currentHotelId.value) || claimedHotels.value[0] || null
))

const currentStatus = computed(() => {
  const row = monitorStatuses.value.find((s) => String(s.hotelId) === currentHotelId.value)
  return row || { lastScrape: null, hasToday: false, sparkline: [] }
})

// 本店今日最低价：latestRooms 全房型最低
const currentPrice = computed(() => {
  const rooms = currentDetail.value?.latestRooms || []
  const prices = rooms.map((r: any) => Number(r.minPrice)).filter((v: number) => v > 0)
  return prices.length ? Math.min(...prices) : null
})

// 趋势：sparkline 最近两点对比（前值>0 才可比，与 HotelCockpitCard 范式一致）
const currentTrendPct = computed(() => {
  const sp = (currentStatus.value.sparkline || []).filter((v: number) => Number.isFinite(v) && v > 0)
  if (sp.length < 2) return null
  const prev = sp[sp.length - 2]
  const curr = sp[sp.length - 1]
  return prev > 0 ? Math.round(((curr - prev) / prev) * 1000) / 10 : null
})

// 数据新鲜度：相对时间文案
const freshText = computed(() => {
  if (!currentStatus.value?.lastScrape) return '尚未采集'
  const ts = new Date(currentStatus.value.lastScrape).getTime()
  if (Number.isNaN(ts)) return '尚未采集'
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60000))
  if (diffMin < 60) return `${diffMin} 分钟前采集`
  if (diffMin < 60 * 24) return `${Math.round(diffMin / 60)} 小时前采集`
  return `${Math.round(diffMin / 60 / 24)} 天前采集`
})

// 竞争圈：detail 响应 nearby（已带价、按套餐 limit 截断）
const currentNearby = computed(() => {
  const rows = currentDetail.value?.nearby
  return Array.isArray(rows) ? rows.map((c: any) => ({
    hotelId: String(c.hotelId || c.id || ''),
    name: c.name || '',
    minPrice: c.minPrice ?? null,
  })) : []
})

const canSeeStock = computed(() => currentDetail.value?.entitlement?.stockFieldVisible !== false)

// 本店房型指标行（today 视图：价格 + 库存 + 趋势 sparkline）
const roomRows = computed(() => {
  const rows = Array.isArray(currentDetail.value?.latestRooms) ? currentDetail.value.latestRooms : []
  const trendMap = new Map<string, any[]>()
  for (const t of currentDetail.value?.roomTrends || []) {
    trendMap.set(t.name, Array.isArray(t.points) ? t.points : [])
  }
  return rows.map((r: any) => ({
    name: r.name || '未命名房型',
    minPrice: Number(r.minPrice) > 0 ? Number(r.minPrice) : null,
    stock: r.stock,
    status: r.status,
    trend: trendMap.get(r.name || '未命名房型') || [],
  }))
})

function providerLabel(providerId?: string) {
  return providerId === 'huazhu' ? '华住' : '锦江'
}

function hotelMeta(hotel: any) {
  const location = String(hotel?.city || hotel?.brand || '').trim()
  return [providerLabel(hotel?.providerId), location].filter(Boolean).join(' · ')
}

// 房型趋势 sparkline（照搬 HotelDetail.vue 既有实现）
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

// ---- 多店切换 ----
function selectHotel(id: string) {
  showPicker.value = false
  if (currentHotelId.value === id) return
  switchHotel(id)
}

function switchHotel(id: string) {
  if (currentHotelId.value === id) return
  currentHotelId.value = id
  setCurrentHotelId(id)
  loadCurrentDetail(id)
  // 历史数据随酒店切换失效，重置懒加载标记
  historyLoadedHotelId = ''
  historyRecords.value = []
  if (activeTab.value === 1) loadHistory(id)
}

// 拉当前酒店的今日详情（房型 + 竞争圈），detailRequestSeq + requestedHotelId 双重竞态防护 —— 照搬 Home.vue 模式
async function loadCurrentDetail(hotelId: string) {
  if (!hotelId) return
  const requestedHotelId = String(hotelId)
  const requestSeq = ++detailRequestSeq
  currentDetail.value = null
  try {
    const detail = await getMonitorDetail(requestedHotelId, 'today')
    if (requestSeq !== detailRequestSeq || currentHotelId.value !== requestedHotelId) return
    currentDetail.value = detail || null
  } catch {
    if (requestSeq !== detailRequestSeq || currentHotelId.value !== requestedHotelId) return
    currentDetail.value = null
  }
}

// 历史 Tab 懒加载：getHistory 近 7 天（请求序号防竞态）
async function loadHistory(hotelId: string) {
  if (!hotelId || historyLoadedHotelId === String(hotelId)) return
  const requestSeq = ++historyRequestSeq
  historyLoading.value = true
  try {
    const records = await getHistory(hotelId, 7)
    if (requestSeq !== historyRequestSeq || currentHotelId.value !== String(hotelId)) return
    historyRecords.value = Array.isArray(records) ? records : []
    historyLoadedHotelId = String(hotelId)
  } catch {
    if (requestSeq !== historyRequestSeq || currentHotelId.value !== String(hotelId)) return
    historyRecords.value = []
  } finally {
    if (requestSeq === historyRequestSeq) historyLoading.value = false
  }
}

// 切到历史 Tab 时按需加载
watch(activeTab, (tab) => {
  if (tab === 1 && currentHotelId.value) loadHistory(currentHotelId.value)
})

// ---- 立即采集 ----
let jobPollTimer: any = null

async function rescrapeNow() {
  if (!currentHotelId.value || scraping.value) return
  scraping.value = true
  try {
    const res = await triggerRefresh(currentHotelId.value)
    showToast(res.message || '已触发立即采集')
    startJobPolling()
  } catch (e: any) {
    showToast(e.message || '触发失败')
  } finally {
    scraping.value = false
  }
}

function startJobPolling() {
  if (jobPollTimer) clearInterval(jobPollTimer)
  jobPollTimer = setInterval(async () => {
    try {
      const job = await getLatestJob(currentHotelId.value)
      const s = job?.status
      if (s && s !== 'queued' && s !== 'running' && jobPollTimer) {
        clearInterval(jobPollTimer)
        jobPollTimer = null
        if (s === 'success') {
          await loadCurrentDetail(currentHotelId.value)
          historyLoadedHotelId = ''
          if (activeTab.value === 1) loadHistory(currentHotelId.value)
        }
      }
    } catch {
      /* 轮询失败静默，下轮重试 */
    }
  }, 3000)
}

// ---- 加载 ----
const load = async () => {
  loading.value = true
  loadError.value = ''
  try {
    const monitors = await getMonitorList('active')
    claimedHotels.value = Array.isArray(monitors) ? monitors : []
    
    // 优先采用全局已选中的酒店，否则取列表第一家
    const fallbackId = claimedHotels.value.length ? String(claimedHotels.value[0].hotelId) : ''
    const targetId = (currentHotelId.value && claimedHotels.value.some(h => String(h.hotelId) === currentHotelId.value))
      ? currentHotelId.value
      : (claimedHotels.value.some(h => String(h.hotelId) === globalHotelId.value) ? globalHotelId.value : fallbackId)
    
    currentHotelId.value = targetId
    if (targetId) setCurrentHotelId(targetId)

    if (claimedHotels.value.length) {
      const statuses = await getMonitorStatus({ status: 'active', includeTrend: true }).catch(() => [])
      monitorStatuses.value = Array.isArray(statuses) ? statuses : []
      await loadCurrentDetail(currentHotelId.value)
      if (activeTab.value === 1) loadHistory(currentHotelId.value)
    }
  } catch (e: any) {
    loadError.value = e.message || '请检查网络后重试'
    showToast(loadError.value)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  // /hotel/:id 重定向携带 ?h=<id> 时优先定位该酒店
  const qh = String(route.query.h || '')
  if (qh) currentHotelId.value = qh
  load()
})
</script>

<style scoped>
.claim-title { font-size: 17px; font-weight: 700; color: var(--text-strong); }
.claim-sub { font-size: 13px; color: var(--text-muted); line-height: 1.6; margin: 8px 0 12px; }
.header-card { margin-bottom: 8px; }
.workspace-tabs { position: relative; z-index: 1; }
/* 移除左右双重 padding，保证卡片与上方 header-card 完全 100% 等宽对齐 */
.tab-body { padding: 10px 0 0; display: grid; gap: 10px; }
.section-head-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.section-title { font-size: 15px; font-weight: 700; color: var(--text-strong); }
.quick-actions { display: flex; align-items: center; gap: 8px; }
.fresh-hint { font-size: 11px; color: var(--text-muted); }
.section-body { padding: 4px 0; }

/* 紧凑型房型表格 */
.compact-room-list {
  display: flex;
  flex-direction: column;
}
.compact-room-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 2px;
  border-bottom: 1px dashed var(--surface-border, #f0f0f0);
}
.compact-room-row:last-child { border-bottom: none; }
.room-left { flex: 1; min-width: 0; }
.room-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-strong);
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.room-mid { flex-shrink: 0; display: flex; align-items: center; }
.mini-spark { display: block; opacity: 0.85; }
.room-right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 82px;
  justify-content: flex-end;
}
.price-text { font-size: 14px; font-weight: 700; color: var(--text-strong); }
.stock-tag {
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  background: #f5f5f5;
  color: var(--text-muted);
}
.stock-tag.soldout {
  background: #fff1f0;
  color: #cf1322;
}

/* 紧凑型历史明细 */
.compact-history-list { display: flex; flex-direction: column; }
.compact-history-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 7px 2px;
  border-bottom: 1px dashed var(--surface-border, #f0f0f0);
  font-size: 13px;
}
.compact-history-row:last-child { border-bottom: none; }
.hist-date { color: var(--text-strong); font-weight: 500; }
.hist-meta { font-size: 12px; color: var(--text-muted); }

.hotel-picker { padding: 8px 16px calc(18px + env(safe-area-inset-bottom)); overflow-y: auto; }
.picker-head {
  position: sticky;
  top: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 0;
  background: var(--surface-elevated);
}
.picker-title { color: var(--text-strong); font-size: 16px; font-weight: 700; }
.picker-close { padding: 6px; border: 0; background: transparent; color: var(--accent-primary); font-size: 14px; }
.picker-row {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 13px 10px;
  border: 0;
  border-bottom: 1px solid var(--surface-border);
  background: transparent;
  text-align: left;
}
.picker-row.selected { background: rgba(25, 137, 250, 0.08); }
.picker-copy { display: grid; gap: 4px; min-width: 0; }
.picker-name { color: var(--text-strong); font-size: 14px; font-weight: 700; }
.picker-meta { color: var(--text-muted); font-size: 12px; }
.picker-check { color: var(--accent-primary); font-size: 18px; }
</style>
