<template>
  <div class="comp-strip">
    <div class="comp-head">
      <div class="comp-title">竞争圈（{{ competitors.length }} 家）</div>
      <button type="button" class="comp-manage" @click="$emit('manage')">调整竞争圈</button>
    </div>

    <div v-if="!competitors.length" class="comp-empty">
      尚无竞争圈数据，添加酒店后会自动按同集团就近建立竞争圈
    </div>

    <div v-else class="comp-list">
      <div v-for="c in competitors" :key="c.hotelId" class="comp-row">
        <div class="comp-name">{{ c.name }}</div>
        <div class="comp-price" :class="{ lead: isLead(c), behind: isBehind(c) }">
          {{ c.minPrice ? `¥${c.minPrice}` : '—' }}
          <span v-if="diffText(c)" class="comp-diff">{{ diffText(c) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

// 竞争圈对比条：展示竞对最新价，与我店价格对比标色
const props = defineProps<{
  competitors: { hotelId: string; name: string; minPrice?: number | null }[]
  myPrice?: number | null
}>()

defineEmits<{ manage: [] }>()

const priced = computed(() => props.competitors.filter((c) => Number(c.minPrice) > 0))

const isLead = (c: { minPrice?: number | null }) => (
  Number(props.myPrice) > 0 && Number(c.minPrice) > 0 && Number(c.minPrice) > Number(props.myPrice)
)
const isBehind = (c: { minPrice?: number | null }) => (
  Number(props.myPrice) > 0 && Number(c.minPrice) > 0 && Number(c.minPrice) < Number(props.myPrice)
)

// 与我店价差：比我高 +N / 比我低 -N
const diffText = (c: { minPrice?: number | null }) => {
  const my = Number(props.myPrice)
  const cp = Number(c.minPrice)
  if (!(my > 0 && cp > 0)) return ''
  const diff = cp - my
  if (diff === 0) return '持平'
  const pct = Math.round((Math.abs(diff) / my) * 100)
  return `${diff > 0 ? '+' : ''}${diff}（${pct}%）`
}

defineExpose({ priced })
</script>

<style scoped>
.comp-strip { display: grid; gap: 8px; position: relative; z-index: 1; min-width: 0; }
.comp-head { display: flex; justify-content: space-between; align-items: center; }
.comp-title { font-size: 13px; font-weight: 700; color: var(--text-strong); }
.comp-manage { border: 0; background: transparent; padding: 0; font: inherit; font-size: 12px; color: var(--accent-primary); cursor: pointer; }
.comp-empty { font-size: 12px; color: var(--text-muted); padding: 8px 0; }
/* grid auto 列最小尺寸=子项 min-content；店名 nowrap 会把列撑出容器 → 必须 min-width:0 打断 */
.comp-list { display: grid; gap: 2px; min-width: 0; }
.comp-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 7px 0; border-bottom: 1px dashed var(--surface-border); min-width: 0; }
.comp-row:last-child { border-bottom: none; }
.comp-name { font-size: 13px; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1 1 0; }
.comp-price { font-size: 14px; font-weight: 700; color: var(--text-strong); flex-shrink: 0; white-space: nowrap; }
.comp-price.lead { color: #1f8f4a; }
.comp-price.behind { color: #cf1322; }
.comp-diff { font-size: 11px; font-weight: 400; color: var(--text-muted); margin-left: 4px; }
</style>
