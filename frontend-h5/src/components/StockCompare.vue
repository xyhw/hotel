<script setup lang="ts">
// 库存/满房率对比（PRO）：各家 soldOutRate 对比条 + 机会标记
import { computed } from 'vue'

interface StockRow {
  hotelId: string
  hotelName: string
  soldOutRate: number | null
  isMine: boolean
  opportunity: boolean
}

const props = defineProps<{
  rows: StockRow[]
}>()

const orderedRows = computed(() => props.rows || [])

function barWidth(rate: number | null) {
  if (rate == null) return 0
  return Math.max(0, Math.min(100, Math.round(rate)))
}
</script>

<template>
  <div class="stock-compare">
    <div v-if="!orderedRows.length" class="empty">暂无库存对比数据</div>
    <div v-for="r in orderedRows" :key="r.hotelId || 'mine'" class="stock-row" :class="{ mine: r.isMine }">
      <div class="row-head">
        <span class="name">{{ r.isMine ? '我的酒店' : r.hotelName }}</span>
        <span class="rate" :class="{ hot: (r.soldOutRate ?? 0) >= 80 }">
          {{ r.soldOutRate != null ? `${r.soldOutRate}%` : '暂无' }}
        </span>
      </div>
      <div class="bar-track">
        <div class="bar" :class="{ mine: r.isMine, hot: (r.soldOutRate ?? 0) >= 80 }" :style="{ width: barWidth(r.soldOutRate) + '%' }" />
      </div>
      <div v-if="r.opportunity" class="opp-tip">满房机会：它高售罄且你价更低，可适度上探</div>
    </div>
  </div>
</template>

<style scoped>
.empty { font-size: 13px; color: var(--text-muted); padding: 8px 0; text-align: center; }
.stock-row { padding: 8px 0; border-bottom: 1px dashed var(--surface-border); }
.stock-row:last-child { border-bottom: none; }
.row-head { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }
.name { color: var(--text-strong); }
.stock-row.mine .name { font-weight: 700; }
.rate { font-weight: 600; color: var(--text-muted); }
.rate.hot { color: #cf1322; }
.bar-track { height: 6px; border-radius: 3px; background: var(--surface-border); overflow: hidden; }
.bar { height: 100%; border-radius: 3px; background: #1652f0; }
.bar.mine { background: #1f8f4a; }
.bar.hot { background: #cf1322; }
.opp-tip { font-size: 11px; color: #d46b08; margin-top: 4px; }
</style>
