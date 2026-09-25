<script setup lang="ts">
// 竞对动态流：调价事件时间线（谁、何时、涨/降多少），行点击下钻
defineProps<{
  events: Array<{
    hotelId: string
    hotelName: string
    scrapedAt: string
    from: number
    to: number
    diff: number
  }>
}>()
const emit = defineEmits<{ (e: 'drill', hotelId: string): void }>()

function timeText(iso: string) {
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return ''
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60000))
  if (diffMin < 60) return `${diffMin} 分钟前`
  if (diffMin < 60 * 24) return `${Math.round(diffMin / 60)} 小时前`
  return `${Math.round(diffMin / 60 / 24)} 天前`
}
</script>

<template>
  <div>
    <div v-if="!events.length" class="empty">暂未监测到竞对调价</div>
    <div v-else class="timeline">
      <button
        v-for="(ev, i) in events"
        :key="`${ev.hotelId}-${ev.scrapedAt}-${i}`"
        type="button"
        class="tl-item"
        @click="ev.hotelId && emit('drill', ev.hotelId)"
      >
        <span class="tl-dot" :class="{ up: ev.diff > 0 }"></span>
        <span class="tl-body">
          <span class="tl-main">
            <b>{{ ev.hotelName }}</b>
            <span class="change" :class="{ down: ev.diff < 0, up: ev.diff > 0 }">
              ¥{{ ev.from }}→¥{{ ev.to }}（{{ ev.diff > 0 ? '↑' : '↓' }}{{ Math.abs(ev.diff) }}）
            </span>
          </span>
          <span class="tl-time">{{ timeText(ev.scrapedAt) }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.empty { font-size: 13px; color: var(--text-muted); padding: 8px 0; text-align: center; }
.timeline { display: grid; }
.tl-item {
  display: flex;
  gap: 8px;
  width: 100%;
  padding: 8px 4px;
  border: 0;
  border-bottom: 1px dashed var(--surface-border);
  background: transparent;
  text-align: left;
  font: inherit;
  align-items: flex-start;
}
.tl-item:last-child { border-bottom: none; }
.tl-dot { width: 8px; height: 8px; border-radius: 99px; background: #cf1322; margin-top: 5px; flex-shrink: 0; }
.tl-dot.up { background: #1f8f4a; }
.tl-body { display: grid; gap: 2px; min-width: 0; flex: 1; }
.tl-main { font-size: 12px; color: var(--text-strong); display: flex; justify-content: space-between; gap: 8px; }
.change { font-weight: 600; }
.change.down { color: #cf1322; }
.change.up { color: #1f8f4a; }
.tl-time { font-size: 11px; color: var(--text-muted); }
</style>
