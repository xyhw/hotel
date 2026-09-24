<template>
  <div class="page">
    <div class="card monitor-toolbar" style="margin-bottom:12px;">
      <div class="title-row">
        <div>
          <div class="title">我的酒店</div>
          <div class="toolbar-sub">统一管理我的酒店、采集状态与竞争圈</div>
        </div>
        <van-button size="small" type="primary" @click="refreshAll" :loading="loading">刷新采集</van-button>
      </div>
      <div class="filter-row">
        <van-button round size="small" :type="status==='all' ? 'primary' : 'default'" @click="changeStatus('all')">全部</van-button>
        <van-button round size="small" :type="status==='active' ? 'primary' : 'default'" @click="changeStatus('active')">监控中</van-button>
        <van-button round size="small" :type="status==='paused' ? 'primary' : 'default'" @click="changeStatus('paused')">已暂停</van-button>
      </div>
    </div>

    <div v-if="loading" class="card">
      <van-skeleton title :row="4" />
    </div>

    <div v-else-if="list.length===0" class="card">
      <van-empty description="还没有添加酒店" />
    </div>

    <div v-else class="monitor-list">
      <div v-for="item in list" :key="item.hotelId" class="monitor-row">
        <div class="monitor-left" @click="goDetail(item)">
          <div class="monitor-name">{{ item.name }}</div>
          <div class="monitor-city">{{ providerLabel(item.providerId) }} · {{ item.city || item.brand || '未设置城市/品牌' }}</div>
          <div class="monitor-info-line">
            <van-tag round size="medium" v-if="item.isActive !== false" type="success">监控中</van-tag>
            <van-tag round size="medium" v-else type="warning">已暂停</van-tag>
            <span class="monitor-info-text">{{ scrapeLabel(item) }}</span>
          </div>
        </div>

        <div class="monitor-right">
          <div v-if="item.sparkline?.length >= 2" class="spark-wrap" @click="goDetail(item)">
            <div class="spark-label">近7天价格趋势</div>
            <svg viewBox="0 0 84 28" class="sparkline" preserveAspectRatio="none">
              <polyline :points="sparklinePoints(item.sparkline)" fill="none" stroke="#1989fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </div>
          <div class="monitor-actions">
            <van-button size="small" plain type="primary" @click="goDetail(item)">查看</van-button>
            <van-button size="small" plain :type="item.isActive !== false ? 'warning' : 'success'" @click="toggleStatus(item)">
              {{ item.isActive !== false ? '暂停' : '恢复' }}
            </van-button>
            <van-button size="small" plain type="danger" @click="remove(item)">删除</van-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showConfirmDialog, showToast } from 'vant'
import { getMonitorStatus, triggerRefresh } from '../services/monitor'
import { removeMonitor, updateMonitorStatus } from '../services/hotels'

const router = useRouter()
const list = ref<any[]>([])
const loading = ref(false)
const status = ref<'all' | 'active' | 'paused'>('all')
const providerLabel = (providerId?: string) => (providerId === 'huazhu' ? '华住' : '锦江')

const diffDays = (d?: string | null) => {
  if (!d) return null
  const t = new Date(d).getTime()
  if (!Number.isFinite(t)) return null
  return Math.floor((Date.now() - t) / (24 * 3600 * 1000))
}

const scrapeLabel = (item: any) => {
  const days = diffDays(item.lastScrape)
  if (days === null) return '未采集'
  if (days <= 0) return '今日已采'
  return `已采集 ${days} 天`
}

const sparklinePoints = (values: number[]) => {
  if (!values?.length) return ''
  const w = 84
  const h = 28
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(1, max - min)
  return values.map((v, i) => {
    const x = values.length === 1 ? 0 : (i * w) / (values.length - 1)
    const y = h - ((v - min) / span) * (h - 4) - 2
    return `${x},${y}`
  }).join(' ')
}

const load = async () => {
  loading.value = true
  try {
    const rows = await getMonitorStatus({ status: status.value, includeTrend: true })
    list.value = Array.isArray(rows) ? rows : []
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

const changeStatus = async (s: 'all' | 'active' | 'paused') => {
  status.value = s
  await load()
}

const goDetail = (item: any) => {
  router.push({ path: `/hotel/${item.hotelId}`, query: { name: item.name || '' } })
}

const refreshAll = async () => {
  try {
    const res = await triggerRefresh()
    showToast(res.message || '已触发')
    await load()
  } catch (e: any) {
    showToast(e.message || '触发失败')
  }
}

const toggleStatus = async (item: any) => {
  const next = !(item.isActive !== false)
  try {
    await updateMonitorStatus(item.hotelId, next)
    showToast(next ? '已恢复监控' : '已暂停监控')
    await load()
  } catch (e: any) {
    showToast(e.message || '操作失败')
  }
}

const remove = async (item: any) => {
  try {
    await showConfirmDialog({ title: '确认移除', message: `确认移除我的酒店「${item.name}」？移除后不再采集与预警` })
  } catch {
    return
  }
  try {
    await removeMonitor(item.hotelId)
    list.value = list.value.filter((x: any) => x.hotelId !== item.hotelId)
    showToast('已删除')
    await load()
  } catch (e: any) {
    showToast(e.message || '删除失败')
  }
}

onMounted(load)
</script>

<style scoped>
.monitor-toolbar { overflow: hidden; }
.title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.toolbar-sub { margin-top: 4px; font-size: 12px; color: #888; }
.filter-row { display: flex; gap: 8px; flex-wrap: wrap; }
.monitor-list { display: flex; flex-direction: column; background: #fff; border-radius: 12px; overflow: hidden; }
.monitor-row { display: flex; gap: 12px; justify-content: space-between; padding: 12px 2px; border-bottom: 1px solid #f2f3f5; }
.monitor-row:last-child { border-bottom: none; }
.monitor-left { min-width: 0; flex: 1; cursor: pointer; }
.monitor-name { font-size: 15px; font-weight: 600; color: #222; line-height: 1.35; }
.monitor-city { margin-top: 4px; color: #888; font-size: 12px; line-height: 1.4; }
.monitor-info-line { margin-top: 8px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.monitor-info-text { font-size: 12px; color: #666; }
.monitor-right { flex-shrink: 0; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
.spark-wrap { width: 84px; height: auto; cursor: pointer; }
.spark-label { margin-bottom: 4px; font-size: 10px; line-height: 1.2; color: #999; text-align: right; }
.sparkline { width: 84px; height: 28px; display: block; }
.monitor-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
</style>
