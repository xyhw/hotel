<template>
  <div class="history-trend">
    <div v-if="priced.length < 2" class="trend-empty">采集样本不足，暂无法绘制走势（至少 2 个有效价格点）</div>
    <template v-else>
      <svg :viewBox="`0 0 ${w} ${h + 18}`" class="trend-svg" preserveAspectRatio="none">
        <line v-for="g in gridLines" :key="g.y" :x1="0" :x2="w" :y1="g.y" :y2="g.y" class="grid" />
        <polyline :points="linePoints" class="line" />
        <circle v-for="(p, i) in pointCoords" :key="i" :cx="p.x" :cy="p.y" r="2.5" class="dot" />
        <text v-for="t in xLabels" :key="t.x" :x="t.x" :y="h + 14" class="x-label">{{ t.text }}</text>
        <text :x="4" :y="gridLines[gridLines.length - 1].y + 10" class="y-label">¥{{ maxPriceText }}</text>
        <text :x="4" :y="gridLines[0].y - 2" class="y-label">¥{{ minPriceText }}</text>
      </svg>
      <div class="trend-summary">
        <span>区间最低 <b>¥{{ minPriceText }}</b></span>
        <span>区间最高 <b>¥{{ maxPriceText }}</b></span>
        <span v-if="avgPriceText !== '-'">区间均价 <b>¥{{ avgPriceText }}</b></span>
        <span>共 {{ priced.length }} 天</span>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// 历史走势图：按天聚合的最低价走势（沿用既有 SVG polyline 范式，props 驱动）
import { computed } from 'vue'

const props = defineProps<{
  records: Array<{ date: string; minPrice: number | null; soldOutRate?: number | null }>
}>()

const w = 320
const h = 120

// 有效价格点（倒序 records 归正序绘制）
const priced = computed(() => props.records
  .map((r) => ({ date: String(r.date || ''), price: Number(r.minPrice) }))
  .filter((r) => r.date && Number.isFinite(r.price) && r.price > 0)
  .reverse())

const minPriceText = computed(() => (priced.value.length ? String(Math.min(...priced.value.map((p) => p.price))) : '-'))
const maxPriceText = computed(() => (priced.value.length ? String(Math.max(...priced.value.map((p) => p.price))) : '-'))
const avgPriceText = computed(() => {
  if (!priced.value.length) return '-'
  const sum = priced.value.reduce((acc, p) => acc + p.price, 0)
  return String(Math.round(sum / priced.value.length))
})

const minPrice = computed(() => (priced.value.length ? Math.min(...priced.value.map((p) => p.price)) : 0))
const maxPrice = computed(() => (priced.value.length ? Math.max(...priced.value.map((p) => p.price)) : 0))
const span = computed(() => (maxPrice.value - minPrice.value) || 1)

const pointCoords = computed(() => priced.value.map((p, i) => ({
  x: priced.value.length === 1 ? w / 2 : (i * (w - 8)) / (priced.value.length - 1) + 4,
  y: h - 8 - ((p.price - minPrice.value) / span.value) * (h - 24),
})))

const linePoints = computed(() => pointCoords.value.map((p) => `${p.x},${p.y}`).join(' '))

const gridLines = computed(() => [0, 1, 2, 3].map((i) => ({
  y: h - 8 - (i / 3) * (h - 24),
})))

// x 轴标签：所有日期（去重后 5-7 天，全部展示或等分展示）
const xLabels = computed(() => {
  const n = priced.value.length
  if (!n) return []
  if (n <= 7) {
    return priced.value.map((p, i) => ({
      x: n === 1 ? w / 2 : (i * (w - 8)) / (n - 1) + 4,
      text: p.date.slice(5),
    }))
  }
  const idx = [0, Math.floor((n - 1) / 2), n - 1]
  return [...new Set(idx)].map((i) => ({
    x: (i * (w - 8)) / (n - 1) + 4,
    text: priced.value[i].date.slice(5),
  }))
})
</script>

<style scoped>
.history-trend { display: grid; gap: 8px; }
.trend-svg { width: 100%; height: 138px; display: block; }
.grid { stroke: rgba(0, 0, 0, 0.06); stroke-width: 1; }
.line { fill: none; stroke: #1989fa; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.dot { fill: #1989fa; }
.x-label, .y-label { font-size: 9px; fill: #999; }
.trend-empty { font-size: 12px; color: var(--text-muted); padding: 8px 0; }
.trend-summary { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; color: var(--text-muted); }
.trend-summary b { color: var(--text-strong); }
</style>
