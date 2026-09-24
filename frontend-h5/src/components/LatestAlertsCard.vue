<template>
  <div class="alert-card">
    <div class="alert-head">
      <div class="alert-title">
        最新预警
        <span v-if="pendingCount > 0" class="alert-pending">{{ pendingCount }} 待处理</span>
      </div>
      <span class="alert-all" @click="$emit('all')">全部</span>
    </div>

    <div v-if="!alerts.length" class="alert-empty">
      暂无预警，一切正常
    </div>

    <div v-else class="alert-list">
      <div
        v-for="a in alerts"
        :key="String(a._id)"
        class="alert-row"
        :class="`sev-${a.severity || 'low'}`"
        @click="$emit('open', a)"
      >
        <span class="sev-dot" />
        <div class="alert-body">
          <div class="alert-text">{{ a.detail || a.title || '价格波动' }}</div>
          <div class="alert-meta">
            <span class="alert-hotel">{{ (a.hotelName || '').slice(0, 14) }}</span>
            <span>{{ relativeTime(a.sentAt || a.createdAt) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 最新预警卡：最近 N 条，severity 色点，点击进详情
defineProps<{
  alerts: {
    _id?: unknown
    title?: string
    detail?: string
    severity?: 'low' | 'medium' | 'high'
    hotelName?: string
    sentAt?: string
    createdAt?: string
  }[]
  pendingCount?: number
}>()

defineEmits<{ all: []; open: [alert: any] }>()

// 相对时间：刚刚 / N分钟前 / N小时前 / M-d HH:mm
function relativeTime(v?: string) {
  if (!v) return ''
  const ts = new Date(v).getTime()
  if (Number.isNaN(ts)) return ''
  const diffMin = Math.round((Date.now() - ts) / 60000)
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  if (diffMin < 60 * 24) return `${Math.round(diffMin / 60)} 小时前`
  const d = new Date(ts)
  const md = `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${md} ${hm}`
}
</script>

<style scoped>
.alert-card { display: grid; gap: 8px; position: relative; z-index: 1; }
.alert-head { display: flex; justify-content: space-between; align-items: center; }
.alert-title { font-size: 13px; font-weight: 700; color: var(--text-strong); display: flex; align-items: center; gap: 8px; }
.alert-pending { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #fff2f0; color: #cf1322; }
.alert-all { font-size: 12px; color: var(--accent-primary); cursor: pointer; }
.alert-empty { font-size: 12px; color: var(--text-muted); padding: 8px 0; }
.alert-list { display: grid; gap: 2px; }
.alert-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0 8px 2px; border-bottom: 1px dashed var(--surface-border); cursor: pointer; }
.alert-row:last-child { border-bottom: none; }
.alert-row.sev-high { border-left: 2px solid #cf1322; padding-left: 8px; }
.alert-row.sev-medium { border-left: 2px solid #ef8b1b; padding-left: 8px; }
.alert-row.sev-low { border-left: 2px solid var(--surface-border); padding-left: 8px; }
.sev-dot { flex-shrink: 0; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: var(--accent-secondary); }
.sev-high .sev-dot { background: #cf1322; }
.sev-medium .sev-dot { background: #ef8b1b; }
.sev-low .sev-dot { background: var(--accent-secondary); }
.alert-body { display: grid; gap: 3px; min-width: 0; flex: 1; }
.alert-text { font-size: 13px; color: var(--text-strong); line-height: 1.45; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.alert-meta { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: var(--text-muted); }
.alert-hotel { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
