<script setup lang="ts">
// 价差走势（PRO）：双曲线 SVG + 周末推演行
// gap = 竞对 - 我（负 = 对方更便宜）；7/30 窗口由调用方传对应窗口对象
import { computed } from 'vue'

interface GapPoint { date: string; gap: number }
interface GapTrendData {
  series: GapPoint[]
  latest: number | null
  days: number
  sufficient: boolean
  projectedWeekendGap: number | null
}

const props = defineProps<{
  gapTrend: GapTrendData | null
  premiumSufficient?: boolean
}>()
const series = computed<GapPoint[]>(() => (props.gapTrend?.series || []))

const chart = computed(() => {
  const pts = series.value
  if (!pts.length) return { line: '', zeroLine: '', dates: [] as string[] }
  const gaps = pts.map(p => p.gap)
  const min = Math.min(0, ...gaps)
  const max = Math.max(0, ...gaps)
  const span = max - min || 1
  const w = 300
  const h = 110
  const xOf = (i: number) => (pts.length <= 1 ? w / 2 : (i * (w - 8)) / (pts.length - 1) + 4)
  const yOf = (v: number) => h - 10 - ((v - min) / span) * (h - 24)
  const line = pts.map((p, i) => `${xOf(i)},${yOf(p.gap)}`).join(' ')
  const zeroLine = `${4},${yOf(0)} ${w - 4},${yOf(0)}`
  return { line, zeroLine, dates: pts.map(p => p.date) }
})

function gapText(v: number) {
  if (v === 0) return '持平'
  return v > 0 ? `它比我高 ¥${Math.abs(v)}` : `它比我低 ¥${Math.abs(v)}`
}
</script>

<template>
  <div class="gap-trend">
    <div v-if="!gapTrend || !series.length" class="empty">暂无可对比的共同采集日数据</div>
    <template v-else>
      <svg viewBox="0 0 300 110" class="chart">
        <line :x1="0" :y1="0" x2="0" y2="0" />
        <polyline :points="chart.zeroLine" fill="none" stroke="#d9d9d9" stroke-width="1" stroke-dasharray="3 3" />
        <polyline :points="chart.line" fill="none" :stroke="'#cf1322'" stroke-width="2" />
      </svg>
      <div class="legend">
        <span>零线 = 双方同价</span>
        <span v-if="series.length">线上 = 它更贵 · 线下 = 它更便宜</span>
      </div>
      <div class="latest-row">
        <span class="latest-label">最新价差</span>
        <span class="latest-val" :class="{ behind: (gapTrend?.latest ?? 0) < 0 }">{{ gapText(gapTrend?.latest ?? 0) }}</span>
      </div>
      <div class="proj-row" v-if="gapTrend?.projectedWeekendGap != null">
        <span class="proj-label">周末推演</span>
        <span class="proj-val" :class="{ behind: (gapTrend.projectedWeekendGap ?? 0) < 0 }">
          {{ gapText(gapTrend.projectedWeekendGap ?? 0) }}（按当前价差 + 双方溢价模式）
        </span>
      </div>
      <div class="proj-row muted" v-else-if="gapTrend?.sufficient">
        <span class="proj-label">周末推演</span>
        <span class="proj-val">溢价数据积累中，暂无法推演</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.empty { font-size: 13px; color: var(--text-muted); padding: 8px 0; text-align: center; }
.chart { width: 100%; height: 110px; display: block; }
.legend { display: flex; gap: 14px; font-size: 11px; color: var(--text-muted); margin-top: 4px; flex-wrap: wrap; }
.latest-row, .proj-row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px dashed var(--surface-border); font-size: 13px; }
.latest-row:last-child, .proj-row:last-child { border-bottom: none; }
.latest-label, .proj-label { color: var(--text-muted); }
.latest-val, .proj-val { font-weight: 600; color: #1f8f4a; }
.latest-val.behind, .proj-val.behind { color: #cf1322; }
.proj-row.muted .proj-val { font-weight: 400; color: var(--text-muted); }
</style>
