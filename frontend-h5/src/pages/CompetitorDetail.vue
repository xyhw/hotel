<script setup lang="ts">
// 竞对下钻详情页：一切数据 vs 我的酒店；无"添加到监控"入口（硬边界）
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getCompetitorCompare } from '../services/monitor'
import type { RoomRow } from '../services/monitor'

const route = useRoute()
const router = useRouter()
const loading = ref(true)
const data = ref<Awaited<ReturnType<typeof getCompetitorCompare>> | null>(null)

const hotelId = computed(() => String(route.query.h || ''))
const compId = computed(() => String(route.params.competitorHotelId))

let requestSeqCounter = 0

onMounted(async () => {
  if (!hotelId.value || !compId.value) {
    router.replace('/circle')
    return
  }
  const requestSeq = ++requestSeqCounter
  try {
    const res = await getCompetitorCompare(hotelId.value, compId.value)
    if (requestSeq !== requestSeqCounter) return
    if (!res.competitor) {
      router.replace('/circle')
      return
    }
    data.value = res
  } catch {
    if (requestSeq !== requestSeqCounter) return
    router.replace('/circle')
  } finally {
    if (requestSeq === requestSeqCounter) loading.value = false
  }
})

// 双曲线走势：竞对（实线）+ 我（虚线），统一归一化
const chart = computed(() => {
  const comp = data.value?.series || []
  const mine = (data.value?.mySeries || []).filter((p) => p.price != null) as Array<{ date: string; price: number }>
  const points = [...comp.map(p => ({ date: p.date, price: p.price, mine: false })), ...mine.map(p => ({ ...p, mine: true }))]
  if (!points.length) return { compLine: '', mineLine: '', dates: [] as string[] }
  const prices = points.map(p => p.price)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const span = max - min || 1
  const w = 300
  const h = 110
  const dateList = Array.from(new Set(points.map(p => p.date)))
  const xOf = (date: string) => (dateList.length <= 1 ? w / 2 : (dateList.indexOf(date) * (w - 8)) / (dateList.length - 1) + 4)
  const yOf = (v: number) => h - 10 - ((v - min) / span) * (h - 24)
  const line = (arr: Array<{ date: string; price: number }>) =>
    arr.map(p => `${xOf(p.date)},${yOf(p.price)}`).join(' ')
  return {
    compLine: line(comp),
    mineLine: line(mine),
    dates: dateList,
  }
})

// 价差走势：series 与 mySeries 按日期对齐算差（comp - mine；负 = 对方更便宜）
const gapSeries = computed(() => {
  const compMap = new Map((data.value?.series || []).map(p => [p.date, p.price]))
  const gaps: Array<{ date: string; gap: number }> = []
  for (const p of data.value?.mySeries || []) {
    if (p.price == null) continue
    const cp = compMap.get(p.date)
    if (cp == null) continue
    gaps.push({ date: p.date, gap: cp - p.price })
  }
  return gaps.slice(-7)
})

function stockText(r: RoomRow) {
  const parts: string[] = []
  if (r.stock != null) parts.push(`库存 ${r.stock}`)
  if (r.status) parts.push(r.status)
  return parts.join(' · ')
}
</script>

<template>
  <div class="page">
    <div v-if="loading" class="card"><van-skeleton title :row="6" /></div>

    <template v-else-if="data">
      <!-- 顶部：竞对信息 + 排名 + 价差 -->
      <div class="card">
        <div class="head">
          <div>
            <div class="name">{{ data.competitor?.hotelName }}</div>
            <div class="meta">
              竞争圈对手 · 今日
              <template v-if="data.competitor?.rank">价格第 {{ data.competitor.rank }} 名</template>
            </div>
          </div>
          <div class="head-price">
            <div class="price">{{ data.competitor?.minPrice != null ? `¥${data.competitor.minPrice}` : '暂无' }}</div>
            <div
              v-if="data.competitor?.gap"
              class="gap"
              :class="{ behind: (data.competitor.gap.abs ?? 0) < 0 }"
            >
              比我{{ (data.competitor.gap?.abs ?? 0) < 0 ? '低' : '高' }}
              ¥{{ Math.abs(data.competitor.gap?.abs ?? 0) }}（{{ data.competitor.gap?.pct }}%）
            </div>
          </div>
        </div>
      </div>

      <!-- 价格走势：双曲线叠加（竞对实线 + 我的基线虚线） -->
      <div class="card">
        <div class="section-title">价格走势（竞对 vs 我）</div>
        <div v-if="!chart.compLine" class="empty">暂无足够数据画走势图</div>
        <template v-else>
          <svg viewBox="0 0 300 110" class="chart">
            <polyline :points="chart.compLine" fill="none" stroke="#cf1322" stroke-width="2" />
            <polyline v-if="chart.mineLine" :points="chart.mineLine" fill="none" stroke="#1652f0" stroke-width="2" stroke-dasharray="5 3" />
          </svg>
          <div class="legend">
            <span><i class="dot comp"></i>它</span>
            <span><i class="dot mine"></i>我（基线）</span>
          </div>
        </template>
      </div>

      <!-- 价差走势 -->
      <div class="card">
        <div class="section-title">价差走势（近 {{ gapSeries.length }} 个采集日）</div>
        <div v-if="!gapSeries.length" class="empty">暂无可对比的日期数据</div>
        <div v-else class="gap-list">
          <div v-for="g in gapSeries" :key="g.date" class="gap-row">
            <span class="date">{{ g.date }}</span>
            <span class="gap-val" :class="{ behind: g.gap < 0, ahead: g.gap > 0 }">
              {{ g.gap === 0 ? '持平' : (g.gap > 0 ? '它比我高 ' : '它比我低 ') + '¥' + Math.abs(g.gap) }}
            </span>
          </div>
        </div>
      </div>

      <!-- 竞对房型价格明细 -->
      <div class="card">
        <div class="section-title">它的房型价格</div>
        <div v-if="!data.rooms.length" class="empty">暂无该竞对的房型采集数据</div>
        <van-cell-group v-else>
          <van-cell v-for="r in data.rooms" :key="r.name" :title="r.name">
            <template #value>
              <span class="price-text">{{ r.minPrice != null ? `¥${r.minPrice}` : '-' }}</span>
            </template>
            <template #label>
              <span>{{ stockText(r) || '—' }}</span>
            </template>
          </van-cell>
        </van-cell-group>
      </div>

      <!-- 逐房型对标 -->
      <div class="card">
        <div class="section-title">逐房型对标（我 vs 它）</div>
        <div v-if="!data.roomCompare.length" class="empty">暂无可对标的房型</div>
        <div v-else class="rc-list">
          <div v-for="rc in data.roomCompare" :key="rc.myRoom" class="rc-row">
            <div class="rc-main">
              <div class="rc-name">我的 {{ rc.myRoom }}</div>
              <div class="rc-name muted">对标 {{ rc.counterpartRoom || '—（取最低价）' }}</div>
            </div>
            <div class="rc-right">
              <div class="rc-prices">
                <span>¥{{ rc.myPrice ?? '-' }}</span>
                <span class="vs">vs</span>
                <span>¥{{ rc.counterpartPrice ?? '-' }}</span>
              </div>
              <div v-if="rc.gap != null" class="gap" :class="{ behind: rc.gap < 0, ahead: rc.gap > 0 }">
                {{ rc.gap === 0 ? '持平' : (rc.gap > 0 ? '它高 ' : '它低 ') + '¥' + Math.abs(rc.gap) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.name { font-size: 16px; font-weight: 700; color: var(--text-strong); }
.meta { font-size: 12px; color: var(--text-muted); margin-top: 4px; }
.head-price { text-align: right; flex-shrink: 0; }
.price { font-size: 20px; font-weight: 700; color: var(--text-strong); }
.gap { font-size: 11px; margin-top: 2px; color: #1f8f4a; }
.gap.behind { color: #cf1322; }

.section-title { font-size: 15px; font-weight: 700; color: var(--text-strong); margin-bottom: 8px; }
.empty { font-size: 13px; color: var(--text-muted); padding: 8px 0; text-align: center; }
.chart { width: 100%; height: 110px; display: block; }
.legend { display: flex; gap: 14px; font-size: 11px; color: var(--text-muted); margin-top: 4px; }
.dot { display: inline-block; width: 10px; height: 3px; border-radius: 2px; margin-right: 4px; vertical-align: middle; }
.dot.comp { background: #cf1322; }
.dot.mine { background: #1652f0; }

.gap-list { display: grid; }
.gap-row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px dashed var(--surface-border); font-size: 13px; }
.gap-row:last-child { border-bottom: none; }
.date { color: var(--text-muted); }
.gap-val { font-weight: 600; }
.gap-val.behind { color: #cf1322; }
.gap-val.ahead { color: #1f8f4a; }

.price-text { font-weight: 600; }
.rc-list { display: grid; }
.rc-row { display: flex; justify-content: space-between; gap: 10px; padding: 10px 0; border-bottom: 1px dashed var(--surface-border); }
.rc-row:last-child { border-bottom: none; }
.rc-main { display: grid; gap: 3px; min-width: 0; }
.rc-name { font-size: 13px; color: var(--text-strong); }
.rc-name.muted { color: var(--text-muted); font-size: 12px; }
.rc-right { text-align: right; flex-shrink: 0; }
.rc-prices { font-size: 13px; font-weight: 600; }
.vs { color: var(--text-muted); font-weight: 400; margin: 0 4px; font-size: 11px; }
</style>
