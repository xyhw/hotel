<template>
  <div class="page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title-row">
        <div>
          <div class="title">竞争圈酒店管理</div>
          <div class="sub-text">
            当前版本先做同集团对比。默认优先使用已缓存候选，只有手动刷新时才重新获取；候选列表最多展示 10 家。
          </div>
        </div>
      </div>

      <div v-if="!competitorManageEnabled" class="permission-tip">
        当前套餐暂不支持自定义竞争圈酒店，系统会自动使用同集团最近的 {{ competitorLimit }} 家酒店作为默认竞争圈。
      </div>

      <van-skeleton v-if="loading" title :row="3" />
      <van-empty v-else-if="monitors.length===0" description="请先添加酒店" />
      <div v-else class="monitor-list">
        <div v-for="item in monitors" :key="item.hotelId" class="monitor-row" @click="openEditor(item)">
          <div class="monitor-main">
            <div class="monitor-name">{{ item.name }}</div>
            <div class="monitor-sub">{{ providerLabel(item.providerId) }} · {{ item.city || item.brand || '未设置城市/品牌' }}</div>
          </div>
          <div class="monitor-side">
            <div class="monitor-meta">已选 {{ item._competitorCount || 0 }}/{{ competitorLimit }}</div>
            <div class="monitor-meta" v-if="item._nextAdjustAt">下次可调：{{ formatTime(item._nextAdjustAt) }}</div>
            <van-button size="small" plain type="primary">
              {{ competitorManageEnabled ? '设置' : '查看默认值' }}
            </van-button>
          </div>
        </div>
      </div>
    </div>

    <van-popup v-model:show="showPopup" position="bottom" round :style="{ height: '72%' }">
      <div class="popup-wrap">
        <div class="popup-title">{{ competitorManageEnabled ? '管理竞争圈酒店' : '默认竞争圈酒店' }}</div>
        <div class="popup-sub">{{ currentMonitor?.name || '' }}</div>
        <div class="popup-tip">
          <template v-if="competitorManageEnabled">
            最多选择 {{ competitorLimit }} 家。{{ currentNextAdjustAt ? `下次可调整：${formatTime(currentNextAdjustAt)}` : '' }}
          </template>
          <template v-else>
            当前套餐不可自定义，系统默认取同集团最近的 {{ competitorLimit }} 家酒店作为竞争圈。
          </template>
        </div>
        <div class="popup-toolbar">
          <span class="popup-source">{{ candidateSourceText }}</span>
          <van-button size="small" plain type="primary" :loading="candidateLoading" @click="refreshCandidates">刷新候选</van-button>
        </div>

        <van-empty v-if="candidateLoading && candidates.length===0" description="正在加载候选酒店" />
        <van-empty v-else-if="candidates.length===0" description="暂无候选酒店" />
        <div v-else class="candidate-list">
          <label v-for="item in candidates" :key="item.hotelId" class="candidate-row">
            <div class="candidate-main">
              <div class="candidate-name">{{ item.name }}</div>
              <div class="candidate-meta">{{ providerLabel(item.providerId) }} · {{ item.city || '' }} <span v-if="item.distance!=null">· 距离 {{ formatDistance(item.distance) }}</span></div>
            </div>
            <input type="checkbox" :checked="selectedIds.includes(item.hotelId)" :disabled="!competitorManageEnabled || (!canAdjustNow && !selectedIds.includes(item.hotelId))" @change="toggleSelected(item.hotelId)" />
          </label>
        </div>

        <div class="popup-actions">
          <van-button block @click="showPopup=false">关闭</van-button>
          <van-button block type="primary" :disabled="!competitorManageEnabled || !canAdjustNow" :loading="saving" @click="saveCurrent">保存</van-button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { showToast } from 'vant'
import { getMonitorList, getCompetitors, updateCompetitors } from '../services/hotels'
import { getProfile } from '../services/profile'
import { currentHotelId as globalHotelId } from '../store/hotelContext'

const route = useRoute()
const loading = ref(false)
const saving = ref(false)
const monitors = ref<any[]>([])
const showPopup = ref(false)
const currentMonitor = ref<any>(null)
const currentNextAdjustAt = ref('')
const canAdjustNow = ref(true)
const competitorManageEnabled = ref(false)
const competitorLimit = ref(3)
const candidates = ref<any[]>([])
const selectedIds = ref<string[]>([])
const candidateLoading = ref(false)
const candidateSource = ref<'cache' | 'live' | 'empty' | ''>('')
let editorRequestSeq = 0

function providerLabel(providerId?: string) {
  return providerId === 'huazhu' ? '华住' : '锦江'
}

const candidateSourceText = computed(() => {
  if (candidateLoading.value) return '正在加载候选...'
  if (candidateSource.value === 'live') return '当前为最新候选'
  if (candidateSource.value === 'cache') return '当前为已缓存候选'
  if (candidateSource.value === 'empty') return '当前暂无已缓存候选'
  return '候选酒店'
})

function formatTime(v: string) {
  if (!v) return '-'
  try {
    const d = new Date(v)
    if (Number.isNaN(d.getTime())) return v
    return d.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return v
  }
}

function formatDistance(distance: any) {
  const n = Number(distance)
  if (!Number.isFinite(n)) return '-'
  return n >= 1000 ? `${(n / 1000).toFixed(1)}km` : `${Math.round(n)}m`
}

function toggleSelected(id: string) {
  if (!competitorManageEnabled.value) return
  const exists = selectedIds.value.includes(id)
  if (exists) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id)
    return
  }
  if (selectedIds.value.length >= competitorLimit.value) return showToast(`最多选择 ${competitorLimit.value} 家`)
  selectedIds.value = [...selectedIds.value, id]
}

async function load() {
  loading.value = true
  try {
    const profile = await getProfile().catch(() => null)
    competitorManageEnabled.value = Boolean(profile?.competitorManageEnabled)

    const rows = await getMonitorList('all')
    const list = Array.isArray(rows) ? rows : []
    monitors.value = list.map((item: any) => ({
      ...item,
      _competitorCount: Array.isArray(item?.competitorHotels) ? item.competitorHotels.length : 0,
      _nextAdjustAt: item?.competitorNextAdjustAt || '',
    }))
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

async function loadCompetitorEditor(item: any, refresh = false) {
  const requestSeq = ++editorRequestSeq
  candidateLoading.value = true
  try {
    const data = await getCompetitors(item.hotelId, { refresh })
    if (requestSeq !== editorRequestSeq) return
    currentMonitor.value = item
    currentNextAdjustAt.value = data?.competitorNextAdjustAt || ''
    canAdjustNow.value = Boolean(data?.canAdjustNow ?? true)
    competitorManageEnabled.value = Boolean(data?.competitorManageEnabled ?? competitorManageEnabled.value)
    const limit = Number(data?.competitorLimit)
    if (Number.isFinite(limit) && limit >= 1) competitorLimit.value = Math.floor(limit)
    candidates.value = Array.isArray(data?.nearbyCandidates) ? data.nearbyCandidates : []
    selectedIds.value = Array.isArray(data?.competitorHotels) ? data.competitorHotels.map((x: any) => String(x.hotelId)) : []
    candidateSource.value = (data?.nearbySource as any) || ''
    showPopup.value = true
    const currentId = String(item?.hotelId || '')
    monitors.value = monitors.value.map((row: any) => (
      String(row.hotelId) === currentId
        ? {
            ...row,
            competitorHotels: data?.competitorHotels || row.competitorHotels || [],
            nearbyCandidates: data?.nearbyCandidates || row.nearbyCandidates || [],
            competitorNextAdjustAt: data?.competitorNextAdjustAt || row.competitorNextAdjustAt || '',
            _competitorCount: Array.isArray(data?.competitorHotels) ? data.competitorHotels.length : row._competitorCount || 0,
            _nextAdjustAt: data?.competitorNextAdjustAt || row._nextAdjustAt || '',
          }
        : row
    ))
  } catch (e: any) {
    if (requestSeq !== editorRequestSeq) return
    showToast(e.message || '加载失败')
  } finally {
    if (requestSeq === editorRequestSeq) candidateLoading.value = false
  }
}

async function openEditor(item: any) {
  await loadCompetitorEditor(item, false)
}

async function refreshCandidates() {
  if (!currentMonitor.value?.hotelId || candidateLoading.value) return
  await loadCompetitorEditor(currentMonitor.value, true)
}

async function saveCurrent() {
  if (!currentMonitor.value?.hotelId) return
  if (!competitorManageEnabled.value) {
    showToast('当前套餐暂不支持自定义竞争圈酒店')
    return
  }
  saving.value = true
  try {
    const picked = candidates.value.filter((x: any) => selectedIds.value.includes(String(x.hotelId)))
    const result = await updateCompetitors(currentMonitor.value.hotelId, picked)
    const nextAdjustAt = result?.competitorNextAdjustAt || ''
    currentNextAdjustAt.value = nextAdjustAt
    showToast('竞争圈酒店已更新')
    monitors.value = monitors.value.map((row: any) => (
      String(row.hotelId) === String(currentMonitor.value.hotelId)
        ? {
            ...row,
            competitorHotels: picked,
            _competitorCount: picked.length,
            competitorNextAdjustAt: nextAdjustAt,
            _nextAdjustAt: nextAdjustAt,
          }
        : row
    ))
    showPopup.value = false
    await load()
  } catch (e: any) {
    showToast(e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

onMounted(async () => {
  await load()
  const qh = String(route.query.h || '').trim()
  if (qh && monitors.value.length) {
    const target = monitors.value.find(m => String(m.hotelId) === qh)
    if (target) {
      await openEditor(target)
    }
  }
})
</script>

<style scoped>
.page { padding: 12px; background: #f7f8fa; min-height: 100vh; }
.title { font-size: 16px; font-weight: 700; color: #222; }
.sub-text { margin-top: 4px; font-size: 12px; color: #888; }
.title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.permission-tip { margin: 10px 0 6px; padding: 10px 12px; border-radius: 10px; background: #fff7e8; color: #ad6800; font-size: 12px; line-height: 1.6; }
.monitor-list { display: flex; flex-direction: column; }
.monitor-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-bottom: 1px solid #f2f3f5; cursor: pointer; }
.monitor-row:last-child { border-bottom: none; }
.monitor-main { min-width: 0; flex: 1; }
.monitor-name { font-size: 15px; font-weight: 600; color: #222; }
.monitor-sub { margin-top: 4px; font-size: 12px; color: #888; }
.monitor-side { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.monitor-meta { font-size: 12px; color: #999; }
.popup-wrap { padding: 16px 16px calc(16px + env(safe-area-inset-bottom)); overflow: auto; height: 100%; box-sizing: border-box; }
.popup-title { font-size: 16px; font-weight: 700; color: #222; }
.popup-sub { margin-top: 6px; font-size: 13px; color: #666; }
.popup-tip { margin-top: 6px; margin-bottom: 12px; font-size: 12px; color: #999; line-height: 1.6; }
.popup-toolbar { margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.popup-source { font-size: 12px; color: #999; }
.candidate-list { display: flex; flex-direction: column; gap: 10px; }
.candidate-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid #f2f3f5; }
.candidate-main { min-width: 0; flex: 1; }
.candidate-name { font-size: 14px; font-weight: 600; color: #222; }
.candidate-meta { margin-top: 4px; font-size: 12px; color: #888; }
.popup-actions { display: flex; gap: 10px; margin-top: 16px; }
</style>