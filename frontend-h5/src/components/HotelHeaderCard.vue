<script setup lang="ts">
// 酒店头部卡片：我的酒店页顶部（名称/集团城市/今日最低价/趋势/新鲜度 + 多店切换器入口）
defineProps<{
  hotelName: string
  hotelMeta: string        // 集团 · 城市
  minPrice: number | null
  trendPct: number | null  // 近7次变化百分比
  freshText: string        // 数据新鲜度文案
  multiHotel: boolean      // 是否有已认领酒店（显示管理/切换入口）
  switchLabel?: string     // 按钮文案：多店「切换酒店」/ 单店「管理酒店」
}>()
const emit = defineEmits<{ (e: 'switch'): void }>()
</script>

<template>
  <div class="hotel-header-card">
    <div class="head-row">
      <div class="head-title">
        <div class="name">{{ hotelName }}</div>
        <div class="meta">{{ hotelMeta }}</div>
      </div>
      <van-button v-if="multiHotel" size="small" plain round @click="emit('switch')">{{ switchLabel || '切换酒店' }}</van-button>
    </div>
    <div class="price-row">
      <div class="price">
        <span v-if="minPrice != null" class="val">¥{{ minPrice }}</span>
        <span v-else class="val muted">暂无</span>
        <span class="label">今日最低价</span>
      </div>
      <div class="trend">
        <span v-if="trendPct != null" :class="['pill', trendPct < 0 ? 'down' : trendPct > 0 ? 'up' : 'flat']">
          {{ trendPct < 0 ? '↓' : trendPct > 0 ? '↑' : '→' }} {{ Math.abs(trendPct).toFixed(1) }}%
        </span>
        <span class="label">{{ freshText }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hotel-header-card { position: relative; z-index: 1; display: grid; gap: 12px; }
.head-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.head-title { display: grid; gap: 4px; min-width: 0; }
.name { font-size: 17px; font-weight: 700; color: var(--text-strong); line-height: 1.35; overflow: hidden; text-overflow: ellipsis; }
.meta { font-size: 12px; color: var(--text-muted); }
.price-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.price { display: flex; align-items: baseline; gap: 8px; }
.val { font-size: 28px; font-weight: 800; color: var(--text-strong); font-family: var(--font-display, inherit); }
.val.muted { font-size: 20px; font-weight: 600; color: var(--text-muted); }
.label { font-size: 12px; color: var(--text-muted); }
.trend { display: flex; align-items: center; gap: 8px; }
.pill { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 13px; font-weight: 700; }
.pill.up { color: #cf1322; background: rgba(207, 19, 34, 0.08); }
.pill.down { color: #1f8f4a; background: rgba(31, 143, 74, 0.08); }
.pill.flat { color: var(--text-muted); background: var(--surface-border, rgba(0, 0, 0, 0.04)); }
</style>
