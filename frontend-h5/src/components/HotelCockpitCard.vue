<template>
  <div class="cockpit-card" :class="{ clickable: true }" @click="$emit('open')">
    <div class="cockpit-head">
      <div class="cockpit-title">
        <div class="cockpit-name">{{ hotel.name }}</div>
        <div class="cockpit-sub">{{ providerLabel }} · {{ hotel.city || hotel.brand || '' }}</div>
      </div>
      <div class="cockpit-badge" :class="{ stale: !status.hasToday }">
        {{ status.hasToday ? '今日已采' : '待采集' }}
      </div>
    </div>

    <div class="cockpit-price-row">
      <div class="cockpit-price">
        <span class="price-num">{{ latestPrice != null ? `¥${latestPrice}` : '—' }}</span>
        <span class="price-label">今日起价</span>
      </div>
      <div class="cockpit-trend" :class="trendClass">
        <template v-if="trendPct != null">{{ trendPct > 0 ? '↑' : trendPct < 0 ? '↓' : '→' }} {{ Math.abs(trendPct) }}%</template>
        <template v-else>—</template>
      </div>
    </div>

    <div class="cockpit-foot">
      <span>{{ freshnessText }}</span>
      <span v-if="sparkText" class="spark">{{ sparkText }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { PROVIDER_LABELS } from '../utils/providers'

// 我的酒店驾驶舱主卡：展示名称/今日价/涨跌/采集新鲜度
const props = defineProps<{
  hotel: { hotelId: string; name: string; city?: string; brand?: string; providerId?: string; competitorHotels?: any[] }
  status: { lastScrape?: string | null; hasToday?: boolean; sparkline?: number[] }
  latestPrice?: number | null
}>()

defineEmits<{ open: [] }>()

const providerLabel = computed(() => PROVIDER_LABELS[String(props.hotel.providerId || '').trim()] || '锦江')

// 涨跌：sparkline 最近两点对比（前值>0 才可比）
const trendPct = computed(() => {
  const sp = (props.status.sparkline || []).filter((v: number) => Number.isFinite(v) && v > 0)
  if (sp.length < 2) return null
  const prev = sp[sp.length - 2]
  const curr = sp[sp.length - 1]
  return prev > 0 ? Math.round(((curr - prev) / prev) * 1000) / 10 : null
})

const trendClass = computed(() => {
  if (trendPct.value == null) return 'flat'
  if (trendPct.value === 0) return 'flat'
  return trendPct.value > 0 ? 'up' : 'down'
})

// 采集新鲜度：相对时间
const freshnessText = computed(() => {
  if (!props.status?.lastScrape) return '尚未采集'
  const ts = new Date(props.status.lastScrape).getTime()
  if (Number.isNaN(ts)) return '尚未采集'
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60000))
  if (diffMin < 60) return `${diffMin} 分钟前采集`
  if (diffMin < 60 * 24) return `${Math.round(diffMin / 60)} 小时前采集`
  return `${Math.round(diffMin / 60 / 24)} 天前采集`
})

const sparkText = computed(() => {
  const sp = (props.status.sparkline || []).filter((v: number) => v > 0)
  return sp.length >= 2 ? `近${sp.length}次 ${sp.map((v: number) => Math.round(v)).join(' · ')}` : ''
})
</script>

<style scoped>
.cockpit-card { position: relative; z-index: 1; display: grid; gap: 10px; }
.clickable { cursor: pointer; }
.cockpit-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.cockpit-title { display: grid; gap: 4px; min-width: 0; }
.cockpit-name { font-size: 17px; font-weight: 700; color: var(--text-strong); line-height: 1.35; }
.cockpit-sub { font-size: 12px; color: var(--text-muted); }
.cockpit-badge { flex-shrink: 0; padding: 3px 10px; border-radius: 999px; font-size: 11px; background: rgba(25, 137, 250, 0.1); color: var(--accent-primary); }
.cockpit-badge.stale { background: rgba(239, 139, 27, 0.12); color: #ef8b1b; }
.cockpit-price-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.cockpit-price { display: flex; align-items: baseline; gap: 8px; }
.price-num { font-size: 28px; font-weight: 800; color: var(--text-strong); font-family: var(--font-display, inherit); }
.price-label { font-size: 12px; color: var(--text-muted); }
.cockpit-trend { font-size: 14px; font-weight: 700; }
.cockpit-trend.up { color: #cf1322; }
.cockpit-trend.down { color: #1f8f4a; }
.cockpit-trend.flat { color: var(--text-muted); font-weight: 400; }
.cockpit-foot { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; color: var(--text-soft); }
.spark { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
