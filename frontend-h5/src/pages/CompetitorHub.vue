<template>
  <div class="page">
    <div class="card hub-head-card">
      <div class="hub-head">
        <div class="hub-title-wrap">
          <div class="hub-title">竞争圈</div>
          <div class="hub-sub">周边竞对价格速览，M2 上线价差矩阵与动态流</div>
        </div>
        <van-button size="small" plain round to="/circle/manage">管理竞对</van-button>
      </div>
    </div>

    <!-- 加载骨架 -->
    <div v-if="loading" class="card"><van-skeleton title :row="4" /></div>

    <!-- 未认领 → 引导 -->
    <div v-else-if="!claimedHotels.length" class="card">
      <div class="empty-guide">
        <div class="empty-icon">⚔️</div>
        <div class="empty-title">先添加你的酒店</div>
        <div class="empty-desc">添加我的酒店后，系统会自动建立周边竞争圈</div>
        <van-button type="primary" round to="/search">添加我的酒店</van-button>
      </div>
    </div>

    <!-- 空态引导 -->
    <div v-else-if="competitors.length === 0" class="card">
      <div class="empty-guide">
        <div class="empty-icon">⚔️</div>
        <div class="empty-title">还没有竞对参照</div>
        <div class="empty-desc">添加 2-3 家周边竞对酒店，解锁价格对比、动态追踪与调价预警</div>
        <van-button type="primary" round to="/circle/manage">+ 添加竞对</van-button>
        <div class="empty-foot">免费版可添加 3 家竞对</div>
      </div>
    </div>

    <!-- 有竞对：简单列表占位（M2 升级为对比矩阵） -->
    <div v-else class="card">
      <div class="my-price-row">
        <span class="my-label">我的酒店今日价</span>
        <span class="my-price">{{ myPrice != null ? `¥${myPrice}` : '暂无' }}</span>
      </div>
      <div class="comp-list">
        <div v-for="c in competitors" :key="c.hotelId || c.hotelName" class="comp-item">
          <span class="name">{{ c.hotelName }}</span>
          <span class="price">
            {{ c.minPrice != null ? `¥${c.minPrice}` : '暂无' }}
            <span v-if="diffText(c)" class="diff" :class="{ behind: isBehind(c) }">{{ diffText(c) }}</span>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 竞争圈壳：nearby 来自 monitor/detail（M2 换 compare 接口）
import { computed, onMounted, ref } from 'vue'
import { getMonitorList } from '../services/hotels'
import { getMonitorDetail } from '../services/monitor'

const loading = ref(true)
const claimedHotels = ref<any[]>([])
const currentHotelId = ref('')
const currentDetail = ref<any>(null)
let detailRequestSeq = 0

const competitors = computed(() => {
  const rows = currentDetail.value?.nearby
  return Array.isArray(rows) ? rows.map((c: any) => ({
    hotelId: String(c.hotelId || c.id || ''),
    hotelName: c.name || '',
    minPrice: c.minPrice ?? null,
  })) : []
})

// 本店今日最低价（与 Home.vue 相同口径）
const myPrice = computed(() => {
  const rooms = currentDetail.value?.latestRooms || []
  const prices = rooms.map((r: any) => Number(r.minPrice)).filter((v: number) => v > 0)
  return prices.length ? Math.min(...prices) : null
})

const isBehind = (c: { minPrice?: number | null }) => (
  Number(myPrice.value) > 0 && Number(c.minPrice) > 0 && Number(c.minPrice) < Number(myPrice.value)
)

// 价差占位：比我高 +N / 比我低 -N
const diffText = (c: { minPrice?: number | null }) => {
  const my = Number(myPrice.value)
  const cp = Number(c.minPrice)
  if (!(my > 0 && cp > 0)) return ''
  const diff = cp - my
  if (diff === 0) return '持平'
  return `${diff > 0 ? '+' : ''}${diff}`
}

// 加载逻辑与 HotelWorkspace 相同范式：requestedHotelId + 请求序号双重竞态防护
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

onMounted(async () => {
  try {
    const monitors = await getMonitorList('active')
    claimedHotels.value = Array.isArray(monitors) ? monitors : []
    currentHotelId.value = claimedHotels.value.length ? String(claimedHotels.value[0].hotelId) : ''
    if (currentHotelId.value) await loadCurrentDetail(currentHotelId.value)
  } catch {
    claimedHotels.value = []
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.hub-head-card { margin-bottom: 12px; }
.hub-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; position: relative; z-index: 1; }
.hub-title-wrap { display: grid; gap: 4px; min-width: 0; }
.hub-title { font-size: 17px; font-weight: 700; color: var(--text-strong); }
.hub-sub { font-size: 12px; color: var(--text-muted); }

.empty-guide { display: grid; gap: 10px; justify-items: center; text-align: center; padding: 18px 12px; }
.empty-icon { font-size: 34px; }
.empty-title { font-size: 16px; font-weight: 700; color: var(--text-strong); }
.empty-desc { font-size: 13px; color: var(--text-muted); line-height: 1.6; }
.empty-foot { font-size: 11px; color: var(--text-muted); margin-top: 2px; }

.my-price-row { display: flex; justify-content: space-between; align-items: center; padding-bottom: 10px; border-bottom: 1px solid var(--surface-border); }
.my-label { font-size: 12px; color: var(--text-muted); }
.my-price { font-size: 16px; font-weight: 700; color: var(--text-strong); }

.comp-list { display: grid; }
.comp-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 0; border-bottom: 1px dashed var(--surface-border); position: relative; z-index: 1; }
.comp-item:last-child { border-bottom: none; }
.name { font-size: 14px; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.price { font-size: 15px; font-weight: 700; color: var(--text-strong); flex-shrink: 0; }
.diff { font-size: 11px; font-weight: 400; color: #1f8f4a; margin-left: 4px; }
.diff.behind { color: #cf1322; }
</style>
