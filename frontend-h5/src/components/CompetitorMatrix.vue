<script setup lang="ts">
// 价格对比矩阵：排名 + 名称 + 价格 + 价差；我方行高亮"基准"；竞对行点击下钻
defineProps<{
  rows: Array<{
    hotelId: string
    hotelName: string
    minPrice: number | null
    isMine: boolean
    rank?: number
    gap: { abs: number; pct: number } | null
  }>
}>()
const emit = defineEmits<{ (e: 'drill', hotelId: string): void }>()

function gapText(gap: { abs: number; pct: number } | null) {
  if (!gap) return ''
  if (gap.abs === 0) return '持平'
  return `${gap.abs > 0 ? '+' : ''}${gap.abs}（${gap.pct > 0 ? '+' : ''}${gap.pct}%）`
}
</script>

<template>
  <div class="matrix">
    <button
      v-for="row in rows"
      :key="row.isMine ? 'mine' : row.hotelId"
      type="button"
      class="matrix-row"
      :class="{ mine: row.isMine }"
      @click="!row.isMine && row.hotelId && emit('drill', row.hotelId)"
    >
      <span class="rank">{{ row.rank ? `第${row.rank}` : '-' }}</span>
      <span class="name">
        {{ row.hotelName }}
        <span v-if="row.isMine" class="mine-tag">基准</span>
      </span>
      <span class="right">
        <span class="price">{{ row.minPrice != null ? `¥${row.minPrice}` : '暂无' }}</span>
        <span
          v-if="!row.isMine && row.gap"
          class="gap"
          :class="{ behind: row.gap.abs < 0, ahead: row.gap.abs > 0 }"
        >{{ gapText(row.gap) }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.matrix { display: grid; }
.matrix-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 6px;
  border: 0;
  border-bottom: 1px dashed var(--surface-border);
  background: transparent;
  text-align: left;
  position: relative;
  z-index: 1;
  font: inherit;
}
.matrix-row:last-child { border-bottom: none; }
.matrix-row.mine { background: rgba(25, 137, 250, 0.07); border-radius: 8px; }
.rank { font-size: 11px; color: var(--text-muted); width: 34px; flex-shrink: 0; }
.name { font-size: 14px; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.mine-tag { font-size: 10px; padding: 1px 6px; border-radius: 4px; background: #eef3ff; color: #1652f0; margin-left: 4px; }
.right { display: flex; flex-direction: column; align-items: flex-end; flex-shrink: 0; }
.price { font-size: 15px; font-weight: 700; color: var(--text-strong); }
.gap { font-size: 11px; }
.gap.behind { color: #cf1322; }
.gap.ahead { color: #1f8f4a; }
</style>
