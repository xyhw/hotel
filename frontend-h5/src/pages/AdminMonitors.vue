<template>
  <div class="page">
    <div class="card" style="margin-bottom: 12px;">
      <div class="title">全局酒店监控</div>
      <div class="filter-grid">
        <van-field v-model="q" label="关键词" placeholder="酒店 / hotelId / 品牌" />
        <van-field v-model="city" label="城市" placeholder="如 上海" />
      </div>
      <div class="toolbar-row">
        <select v-model="active" class="plain-select">
          <option value="all">全部状态</option>
          <option value="active">活跃监控</option>
          <option value="paused">已暂停</option>
        </select>
        <van-button size="small" type="primary" :loading="loading" @click="search">查询</van-button>
      </div>
    </div>

    <div class="card">
      <div class="title-row">
        <div class="title">监控列表</div>
        <div class="sub-text">共 {{ total }} 家酒店，当前第 {{ page }} / {{ totalPages }} 页</div>
      </div>

      <van-skeleton v-if="loading && list.length === 0" title :row="4" />
      <van-empty v-else-if="!loading && list.length === 0" description="暂无监控酒店" />

        <div v-else class="monitor-list">
        <div v-for="item in list" :key="item.hotelId" class="monitor-row">
          <div class="monitor-main">
            <div class="monitor-name">{{ item.name || item.hotelId }}</div>
            <div class="monitor-sub">{{ providerLabel(item.providerId) }} · {{ item.hotelId }} · {{ item.brand || '-' }} · {{ item.city || '-' }}</div>
            <div class="monitor-meta">
              <span>订阅 {{ item.activeMonitorCount }}/{{ item.monitorCount }}</span>
              <span>最低价 {{ formatPrice(item.lastPrice) }}</span>
              <span>售罄率 {{ formatPercent(item.soldOutRate) }}</span>
            </div>
            <div class="monitor-meta">
              <span>最近采集 {{ formatTime(item.lastUpdate) }}</span>
              <span>最近任务 {{ item.latestJobStatus || '-' }}</span>
              <span>{{ item.latestChannelUsed || item.latestErrorLayer || '-' }}</span>
            </div>
          </div>
          <div class="monitor-actions">
            <van-button size="small" plain type="primary" @click="openDetail(item)">详情</van-button>
            <van-button size="small" type="success" :loading="refreshingHotelId === item.hotelId" @click="refresh(item)">刷新</van-button>
          </div>
        </div>
      </div>

      <div class="pager-row">
        <van-button size="small" :disabled="page <= 1 || loading" @click="prevPage">上一页</van-button>
        <van-button size="small" :disabled="page >= totalPages || loading" @click="nextPage">下一页</van-button>
      </div>
    </div>

    <van-popup v-model:show="detailVisible" position="bottom" round :style="{ height: '78%' }">
      <div class="popup-wrap">
        <div class="popup-title">{{ detail.hotel?.name || detail.hotel?.hotelId || '酒店详情' }}</div>
        <div class="popup-sub">{{ providerLabel(detail.hotel?.providerId) }} · {{ detail.hotel?.hotelId || '' }} · {{ detail.hotel?.city || '-' }}</div>

        <div class="detail-grid">
          <div class="detail-card">
            <div class="detail-label">活跃订阅</div>
            <div class="detail-value">{{ detail.hotel?.activeMonitorCount ?? 0 }}</div>
          </div>
          <div class="detail-card">
            <div class="detail-label">最近价格</div>
            <div class="detail-value">{{ formatPrice(detail.hotel?.latestPrice) }}</div>
          </div>
          <div class="detail-card">
            <div class="detail-label">7天失败率</div>
            <div class="detail-value">{{ formatPercent(detail.hotel?.failRate7d) }}</div>
          </div>
          <div class="detail-card">
            <div class="detail-label">最近采集</div>
            <div class="detail-value detail-small">{{ formatTime(detail.hotel?.latestScrapedAt) }}</div>
          </div>
        </div>

        <div class="section-title">订阅用户</div>
        <van-empty v-if="!(detail.subscribers || []).length" description="暂无订阅用户" />
        <div v-else class="section-list">
          <div v-for="item in detail.subscribers" :key="item.id" class="section-row">
            <div class="section-main">
              <div class="section-name">{{ item.nickname || item.username || item.userId }}</div>
              <div class="section-sub">{{ item.plan }} · {{ item.role }} · {{ item.isActive ? '监控中' : '已暂停' }}</div>
            </div>
            <div class="section-side">{{ item.competitorCount }} 家竞圈</div>
          </div>
        </div>

        <div class="section-title">最近任务</div>
        <van-empty v-if="!(detail.jobs || []).length" description="暂无任务" />
        <div v-else class="section-list">
          <div v-for="job in detail.jobs.slice(0, 8)" :key="job.id" class="section-row">
            <div class="section-main">
              <div class="section-name">{{ job.status }} · {{ job.channelUsed || '-' }}</div>
              <div class="section-sub">{{ formatTime(job.queuedAt) }} · {{ job.errorCode || '无错误码' }}</div>
            </div>
            <div class="section-side">{{ job.durationMs || 0 }}ms</div>
          </div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { getAdminMonitorDetail, getAdminMonitors, triggerAdminMonitorRefresh } from '../services/admin'

const list = ref<any[]>([])
const loading = ref(false)
const detailVisible = ref(false)
const detail = ref<any>({})
const q = ref('')
const city = ref('')
const active = ref('all')
const page = ref(1)
const limit = ref(10)
const total = ref(0)
const refreshingHotelId = ref('')

function providerLabel(providerId?: string) {
  return providerId === 'huazhu' ? '华住' : '锦江'
}

const totalPages = computed(() => Math.max(1, Math.ceil((total.value || 0) / (limit.value || 10))))

function formatTime(value: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function formatPrice(value: number) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? `¥${value}` : '-'
}

function formatPercent(value: number) {
  return Number.isFinite(Number(value)) ? `${value}%` : '-'
}

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    const res = await getAdminMonitors({
      q: q.value || undefined,
      city: city.value || undefined,
      active: active.value,
      page: page.value,
      limit: limit.value,
    })
    list.value = res.list || []
    total.value = Number(res.total || 0)
  } catch (error: any) {
    showToast(error.message || '加载失败')
  } finally {
    loading.value = false
  }
}

async function search() {
  page.value = 1
  await load()
}

async function prevPage() {
  if (page.value <= 1) return
  page.value -= 1
  await load()
}

async function nextPage() {
  if (page.value >= totalPages.value) return
  page.value += 1
  await load()
}

async function openDetail(item: any) {
  try {
    const res = await getAdminMonitorDetail(item.hotelId)
    detail.value = res
    detailVisible.value = true
  } catch (error: any) {
    showToast(error.message || '加载详情失败')
  }
}

async function refresh(item: any) {
  refreshingHotelId.value = item.hotelId
  try {
    await triggerAdminMonitorRefresh(item.hotelId)
    showToast('已触发采集')
    await load()
  } catch (error: any) {
    showToast(error.message || '触发失败')
  } finally {
    refreshingHotelId.value = ''
  }
}

onMounted(load)
</script>

<style scoped>
.filter-grid { display: grid; gap: 8px; }
.toolbar-row { margin-top: 8px; display: flex; gap: 8px; align-items: center; }
.plain-select { flex: 1; border: 1px solid #ddd; border-radius: 8px; padding: 8px; background: #fff; }
.sub-text { font-size: 12px; color: #888; }
.monitor-list { display: flex; flex-direction: column; gap: 12px; }
.monitor-row { border-bottom: 1px solid #f2f3f5; padding: 12px 0; }
.monitor-main { display: flex; flex-direction: column; gap: 6px; }
.monitor-name { font-size: 15px; font-weight: 700; color: #222; }
.monitor-sub, .monitor-meta { font-size: 12px; color: #666; display: flex; gap: 10px; flex-wrap: wrap; }
.monitor-actions { margin-top: 10px; display: flex; gap: 8px; }
.pager-row { margin-top: 12px; display: flex; justify-content: space-between; }
.popup-wrap { padding: 16px; overflow: auto; height: 100%; box-sizing: border-box; }
.popup-title { font-size: 16px; font-weight: 700; color: #222; }
.popup-sub { margin-top: 6px; font-size: 12px; color: #888; }
.detail-grid { margin-top: 12px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.detail-card { background: #f7f8fa; border-radius: 10px; padding: 10px; }
.detail-label { font-size: 12px; color: #888; }
.detail-value { margin-top: 4px; font-size: 16px; font-weight: 700; color: #222; }
.detail-small { font-size: 13px; font-weight: 600; }
.section-title { margin-top: 16px; margin-bottom: 8px; font-size: 14px; font-weight: 700; color: #222; }
.section-list { display: flex; flex-direction: column; gap: 8px; }
.section-row { display: flex; justify-content: space-between; gap: 10px; border-bottom: 1px solid #f2f3f5; padding-bottom: 8px; }
.section-main { min-width: 0; flex: 1; }
.section-name { font-size: 13px; font-weight: 600; color: #222; }
.section-sub { margin-top: 4px; font-size: 12px; color: #888; }
.section-side { font-size: 12px; color: #666; white-space: nowrap; }
</style>
