<template>
  <div class="page">
    <!-- 主数据加载失败：显式重试，不能误判为“未认领” -->
    <div v-if="!loading && loadError" class="card load-error">
      <div class="claim-title">驾驶舱加载失败</div>
      <div class="claim-sub">{{ loadError }}</div>
      <van-button type="primary" block @click="load">重新加载</van-button>
    </div>

    <!-- ===== 态一：未认领 → 引导 ===== -->
    <template v-else-if="!loading && claimedHotels.length===0">
      <div class="card home-hero" style="margin-bottom:12px;">
        <div class="hero-kicker">HOTEL OPS SIGNAL DESK</div>
        <div class="hero-copy">
          <div class="title">HotelRadar</div>
          <div class="hero-sub">监控、预警、分析都从这里开始。先看重点，再决定今天先处理哪家酒店。</div>
        </div>
      </div>
      <div class="card claim-guide">
        <div class="claim-title">认领你的酒店，开始监控</div>
        <div class="claim-sub">添加后自动开始采集价格与库存，并配置你的竞争圈。</div>
        <van-button type="primary" block @click="goSearchPage">立即认领</van-button>
      </div>
    </template>

    <!-- ===== 态二/三：驾驶舱 ===== -->
    <template v-else-if="!loading">
      <!-- 状态条 -->
      <div class="cockpit-status-bar">
        <span>待处理 <b class="pending-num">{{ alertSummary.pendingCount }}</b></span>
        <span>未读 <b>{{ alertSummary.unreadCount }}</b></span>
        <span>我的酒店 <b>{{ claimedHotels.length }}</b></span>
      </div>

      <!-- 多店切换 chips（>1 家才显示） -->
      <div v-if="claimedHotels.length > 1" class="hotel-chips">
        <button
          v-for="h in claimedHotels"
          :key="h.hotelId"
          class="chip"
          :class="{ active: h.hotelId === currentHotelId }"
          @click="switchHotel(h.hotelId)"
        >
          {{ h.name }}
        </button>
      </div>

      <!-- 我的酒店主卡 -->
      <div class="card" v-if="currentHotel">
        <HotelCockpitCard
          :hotel="currentHotel"
          :status="currentStatus"
          :latest-price="currentPrice"
          @open="goDetail(currentHotel)"
        />
      </div>

      <!-- 竞争圈 -->
      <div class="card">
        <CompetitorStrip
          :competitors="currentNearby"
          :my-price="currentPrice"
          @manage="router.push('/competitors')"
        />
      </div>

      <!-- 最新预警 -->
      <div class="card">
        <LatestAlertsCard
          :alerts="latestAlerts"
          :pending-count="alertSummary.pendingCount"
          @all="router.push('/alerts')"
          @open="openAlert"
        />
      </div>

      <!-- 多店入口（hotelLimit>1 才显示） -->
      <div v-if="canClaimMore" class="claim-more-row">
        <van-button size="small" plain type="primary" @click="goSearchPage">+ 认领酒店</van-button>
      </div>
    </template>

    <!-- 加载骨架 -->
    <van-skeleton v-if="loading" title :row="6" style="margin: 12px" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'vant'
import { getAlertSummary, getAlerts } from '../services/alerts'
import { getMonitorList } from '../services/hotels'
import { getMonitorStatus, getMonitorDetail } from '../services/monitor'
import { getProfile } from '../services/profile'
import HotelCockpitCard from '../components/HotelCockpitCard.vue'
import CompetitorStrip from '../components/CompetitorStrip.vue'
import LatestAlertsCard from '../components/LatestAlertsCard.vue'

const router = useRouter()

const loading = ref(true)
const loadError = ref('')
const claimedHotels = ref<any[]>([])
const alertSummary = ref({ unreadCount: 0, pendingCount: 0 })
const latestAlerts = ref<any[]>([])
const monitorStatuses = ref<any[]>([])
const hotelLimit = ref(1)
const currentHotelId = ref('')

// ---- 派生数据 ----
const currentHotel = computed(() => (
  claimedHotels.value.find((h) => String(h.hotelId) === currentHotelId.value) || claimedHotels.value[0] || null
))

const currentStatus = computed(() => {
  const row = monitorStatuses.value.find((s) => String(s.hotelId) === currentHotelId.value)
  return row || { lastScrape: null, hasToday: false, sparkline: [] }
})

// 本店今日价 + 竞争圈带价：复用 detail 接口（scope=today 响应已含 latestRooms/nearby，零后端改动）
const currentDetail = ref<any>(null)

const currentPrice = computed(() => {
  const rooms = currentDetail.value?.latestRooms || []
  const prices = rooms.map((r: any) => Number(r.minPrice)).filter((v: number) => v > 0)
  return prices.length ? Math.min(...prices) : null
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

const canClaimMore = computed(() => hotelLimit.value > 1 || claimedHotels.value.length === 0)

// ---- 跳转 ----
function goSearchPage() { router.push('/search') }
function goDetail(item: any) { if (item) router.push(`/hotel/${item.hotelId}`) }

function openAlert(a: any) {
  const url = a?.actionUrl || (a?.hotelId ? `/hotel/${a.hotelId}` : '/alerts')
  router.push(url)
}

function switchHotel(id: string) {
  if (currentHotelId.value === id) return
  currentHotelId.value = id
  loadCurrentDetail(id)
}

// 拉当前酒店的今日详情（价格 + 竞争圈），失败静默降级
async function loadCurrentDetail(hotelId: string) {
  if (!hotelId) return
  const requestedHotelId = String(hotelId)
  currentDetail.value = null
  try {
    const detail = await getMonitorDetail(requestedHotelId, 'today')
    if (currentHotelId.value !== requestedHotelId) return
    currentDetail.value = detail || null
  } catch {
    if (currentHotelId.value !== requestedHotelId) return
    currentDetail.value = null
  }
}

// ---- 加载 ----
const load = async () => {
  loading.value = true
  loadError.value = ''
  try {
    const [monitors, alertResp] = await Promise.all([
      getMonitorList('active'),
      getAlertSummary().catch(() => ({ unreadCount: 0, pendingCount: 0 })),
    ])
    claimedHotels.value = Array.isArray(monitors) ? monitors : []
    currentHotelId.value = claimedHotels.value.length ? String(claimedHotels.value[0].hotelId) : ''

    // 已认领才拉：趋势/预警/套餐信息
    if (claimedHotels.value.length) {
      const [statuses, alertsPage, profile] = await Promise.all([
        getMonitorStatus({ status: 'active', includeTrend: true }).catch(() => []),
        getAlerts({ limit: 3 }).catch(() => ({ alerts: [] })),
        getProfile().catch(() => null),
      ])
      monitorStatuses.value = Array.isArray(statuses) ? statuses : []
      latestAlerts.value = Array.isArray(alertsPage?.alerts) ? alertsPage.alerts.slice(0, 3) : []
      hotelLimit.value = Number(profile?.hotelLimit) || 1
      await loadCurrentDetail(currentHotelId.value)
    }
  } catch (e: any) {
    loadError.value = e.message || '请检查网络后重试'
    showToast(loadError.value)
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<style scoped>
/* ===== 未认领引导 ===== */
.claim-guide, .load-error { display: grid; gap: 12px; position: relative; z-index: 1; }
.claim-title { font-size: 17px; font-weight: 700; color: var(--text-strong); }
.claim-sub { font-size: 13px; color: var(--text-muted); line-height: 1.6; }

/* ===== 驾驶舱 ===== */
.cockpit-status-bar {
  display: flex;
  gap: 16px;
  padding: 10px 14px;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--text-soft);
  background: var(--surface-elevated);
  border: 1px solid var(--surface-border);
  border-radius: 12px;
}
.cockpit-status-bar b { color: var(--text-strong); font-weight: 700; margin-left: 2px; }
.cockpit-status-bar .pending-num { color: #cf1322; }

.hotel-chips {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.chip {
  flex-shrink: 0;
  max-width: 160px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--surface-border);
  background: var(--surface-elevated);
  color: var(--text-strong);
  font-size: 12px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip.active {
  border-color: var(--accent-primary);
  color: var(--accent-primary);
  background: rgba(25, 137, 250, 0.08);
}

.claim-more-row { display: flex; justify-content: center; padding: 4px 0 12px; }

/* hero 氛围（未认领态保留） */
.home-hero { overflow: hidden; }
.hero-kicker { position: relative; z-index: 1; display: inline-flex; padding: 5px 10px; border-radius: 999px; font-size: 11px; letter-spacing: 0.16em; color: var(--accent-secondary); background: rgba(25, 137, 250, 0.08); }
.hero-copy { position: relative; z-index: 1; display: grid; gap: 10px; margin-top: 12px; }
.hero-sub { color: var(--text-muted); margin: 0; line-height: 1.7; }

:global(:root[data-ui-theme='editorial']) .hero-kicker {
  background: rgba(140, 79, 34, 0.1);
}

:global(:root[data-ui-theme='editorial']) .home-hero {
  background:
    linear-gradient(145deg, rgba(255, 247, 234, 0.90), rgba(255, 252, 246, 0.68)),
    repeating-linear-gradient(90deg, rgba(140, 79, 34, 0.04) 0, rgba(140, 79, 34, 0.04) 1px, transparent 1px, transparent 22px);
}
</style>
