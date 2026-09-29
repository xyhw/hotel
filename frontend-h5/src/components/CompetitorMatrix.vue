<script setup lang="ts">
// 价格对比矩阵：排名 + 名称 + 价格 + 价差；我方行高亮"基准"；竞对行点击下钻
// 支持按价格升序/价格降序/价差绝对值排序
import { computed, ref } from 'vue'

const props = defineProps<{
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

// 排序模式: price_asc (价格低到高) | price_desc (价格高到低) | gap_desc (价差幅度)
type SortMode = 'price_asc' | 'price_desc' | 'gap_desc'
const sortMode = ref<SortMode>('price_asc')

function togglePriceSort() {
  if (sortMode.value === 'price_asc') {
    sortMode.value = 'price_desc'
  } else {
    sortMode.value = 'price_asc'
  }
}

function setSortMode(mode: SortMode) {
  sortMode.value = mode
}

const sortedRows = computed(() => {
  const list = [...props.rows]
  if (sortMode.value === 'price_asc') {
    return list.sort((a, b) => {
      const pa = a.minPrice ?? 999999
      const pb = b.minPrice ?? 999999
      return pa - pb
    })
  }
  if (sortMode.value === 'price_desc') {
    return list.sort((a, b) => {
      const pa = a.minPrice ?? -1
      const pb = b.minPrice ?? -1
      return pb - pa
    })
  }
  if (sortMode.value === 'gap_desc') {
    return list.sort((a, b) => {
      const ga = Math.abs(a.gap?.abs ?? 0)
      const gb = Math.abs(b.gap?.abs ?? 0)
      return gb - ga
    })
  }
  return list
})

function gapText(gap: { abs: number; pct: number } | null) {
  if (!gap) return ''
  if (gap.abs === 0) return '持平'
  return `${gap.abs > 0 ? '+' : ''}${gap.abs}（${gap.pct > 0 ? '+' : ''}${gap.pct}%）`
}
</script>

<template>
  <div class="matrix">
    <!-- 顶部排序控制栏 -->
    <div class="sort-bar">
      <span class="sort-tip">共 {{ rows.length }} 家酒店</span>
      <div class="sort-btns">
        <button
          type="button"
          class="sort-btn"
          :class="{ active: sortMode === 'price_asc' || sortMode === 'price_desc' }"
          @click="togglePriceSort"
        >
          价格 {{ sortMode === 'price_asc' ? '↑' : sortMode === 'price_desc' ? '↓' : '' }}
        </button>
        <button
          type="button"
          class="sort-btn"
          :class="{ active: sortMode === 'gap_desc' }"
          @click="setSortMode('gap_desc')"
        >
          价差幅度
        </button>
      </div>
    </div>

    <div class="matrix-list">
      <button
        v-for="(row, idx) in sortedRows"
        :key="row.isMine ? 'mine' : row.hotelId"
        type="button"
        class="matrix-row"
        :class="{ mine: row.isMine }"
        @click="!row.isMine && row.hotelId && emit('drill', row.hotelId)"
      >
        <span class="rank">#{{ idx + 1 }}</span>
        <div class="name-box">
          <span class="name">{{ row.hotelName }}</span>
          <span v-if="row.isMine" class="mine-tag">基准</span>
        </div>
        <div class="right">
          <span class="price">{{ row.minPrice != null ? `¥${row.minPrice}` : '暂无' }}</span>
          <span
            v-if="!row.isMine && row.gap"
            class="gap"
            :class="{ behind: row.gap.abs < 0, ahead: row.gap.abs > 0 }"
          >{{ gapText(row.gap) }}</span>
          <span v-else-if="row.isMine" class="gap-placeholder">本店价格</span>
        </div>
      </button>
    </div>
  </div>
</template>

<style scoped>
.matrix { display: flex; flex-direction: column; }
.sort-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 2px 10px;
  border-bottom: 1px solid var(--surface-border, #f0f0f0);
  margin-bottom: 4px;
}
.sort-tip { font-size: 11px; color: var(--text-muted, #999); }
.sort-btns { display: flex; align-items: center; gap: 6px; }
.sort-btn {
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 12px;
  border: 1px solid var(--surface-border, #d9d9d9);
  background: var(--surface-bg, #fff);
  color: var(--text-muted, #666);
  cursor: pointer;
  line-height: 1.2;
}
.sort-btn.active {
  border-color: var(--accent-primary, #1989fa);
  background: rgba(25, 137, 250, 0.08);
  color: var(--accent-primary, #1989fa);
  font-weight: 600;
}

.matrix-list { display: flex; flex-direction: column; }
.matrix-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 4px;
  border: 0;
  border-bottom: 1px dashed var(--surface-border, #f0f0f0);
  background: transparent;
  text-align: left;
  position: relative;
  font: inherit;
  box-sizing: border-box;
}
.matrix-row:last-child { border-bottom: none; }
.matrix-row.mine { background: rgba(25, 137, 250, 0.06); border-radius: 6px; }

.rank {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted, #888);
  width: 24px;
  flex-shrink: 0;
  text-align: center;
}

/* 酒店名称：弹性收缩，允许最多 2 行展示，避免分店名过早被截断成省略号 */
.name-box {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.name {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--text-strong, #222);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  word-break: break-all;
}
.mine-tag {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
  background: #eef3ff;
  color: #1652f0;
  flex-shrink: 0;
  font-weight: 600;
}

/* 右侧数值区：固定最小宽度 100px 并右对齐，确保价格和百分比绝对不被推到屏幕外 */
.right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
  min-width: 100px;
  text-align: right;
}
.price {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-strong, #222);
  white-space: nowrap;
}
.gap {
  font-size: 11px;
  white-space: nowrap;
  margin-top: 1px;
}
.gap.behind { color: #cf1322; }
.gap.ahead { color: #1f8f4a; }
.gap-placeholder { font-size: 10px; color: var(--text-muted, #999); }
</style>
