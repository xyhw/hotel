<template>
  <div class="page">
    <div class="card hub-head-card">
      <div class="hub-head">
        <div class="hub-title-wrap">
          <div class="hub-title">竞争圈</div>
          <div class="hub-sub">价格对比矩阵 · 竞对动态流 · 点击竞对查看详情</div>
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

    <!-- 空态引导：无竞对时展示 -->
    <div v-else-if="showEmptyGuide" class="card">
      <div class="empty-guide">
        <div class="empty-icon">⚔️</div>
        <div class="empty-title">还没有竞对参照</div>
        <div class="empty-desc">添加 2-3 家周边竞对酒店，解锁价格对比、动态追踪与调价预警</div>
        <van-button type="primary" round to="/circle/manage">+ 添加竞对</van-button>
        <div class="empty-foot">免费版可添加 3 家竞对</div>
      </div>
    </div>

    <!-- 有竞对：价格对比矩阵 + 竞对动态流 -->
    <div v-else class="card">
      <div class="section-title">价格对比矩阵</div>
      <CompetitorMatrix :rows="matrixRows" @drill="goDetail" />
    </div>
    <div v-if="!loading && claimedHotels.length && events.length" class="card">
      <div class="section-title">竞对动态流</div>
      <CompetitorEvents :events="events" @drill="goDetail" />
    </div>
  </div>
</template>

<script setup lang="ts">
// 竞争圈页：compare 接口驱动的矩阵与动态流
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { getMonitorList } from '../services/hotels'
import { getCompare } from '../services/monitor'
import type { CompareMatrixRow, CompetitorEvent } from '../services/monitor'
import CompetitorMatrix from '../components/CompetitorMatrix.vue'
import CompetitorEvents from '../components/CompetitorEvents.vue'

const router = useRouter()
const loading = ref(true)
const claimedHotels = ref<any[]>([])
const currentHotelId = ref('')
const compareData = ref<Awaited<ReturnType<typeof getCompare>> | null>(null)
let detailRequestSeq = 0

// 矩阵行：优先取 compare 响应；接口无数据时退化为空（空态引导仍由 claimedHotels 判定）
const matrixRows = computed<CompareMatrixRow[]>(() => compareData.value?.matrix || [])
const events = computed<CompetitorEvent[]>(() => (compareData.value?.events || []).slice(0, 20))
const hasCompetitors = computed(() => matrixRows.value.some((r) => !r.isMine))

// 空态引导保留：无竞对时展示（hasCompetitors 判定）
const showEmptyGuide = computed(() => !loading.value && claimedHotels.value.length > 0 && !hasCompetitors.value)

function goDetail(hotelId: string) {
  router.push({ path: `/circle/competitor/${encodeURIComponent(hotelId)}`, query: { h: currentHotelId.value } })
}

// 加载逻辑与 HotelWorkspace 相同范式：requestedHotelId + 请求序号双重竞态防护
async function loadCompare(hotelId: string) {
  if (!hotelId) return
  const requestedHotelId = String(hotelId)
  const requestSeq = ++detailRequestSeq
  compareData.value = null
  try {
    const res = await getCompare(requestedHotelId)
    if (requestSeq !== detailRequestSeq || currentHotelId.value !== requestedHotelId) return
    compareData.value = res
  } catch {
    if (requestSeq !== detailRequestSeq || currentHotelId.value !== requestedHotelId) return
    compareData.value = null
  }
}

onMounted(async () => {
  try {
    const monitors = await getMonitorList('active')
    claimedHotels.value = Array.isArray(monitors) ? monitors : []
    currentHotelId.value = claimedHotels.value.length ? String(claimedHotels.value[0].hotelId) : ''
    if (currentHotelId.value) await loadCompare(currentHotelId.value)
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
