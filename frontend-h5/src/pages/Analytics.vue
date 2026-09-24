<template>
  <div class="page ai-page">
    <div class="card hero-card" style="margin-bottom:12px;">
      <div class="title-row">
        <div>
          <div class="title">AI建议</div>
          <div class="hero-sub">每家酒店一张卡片，先看摘要和重要提醒，再点进去看完整建议。</div>
        </div>
        <div class="hero-actions">
          <van-tag type="primary">{{ planLabel }}</van-tag>
          <van-button size="small" plain type="primary" :loading="loading" @click="reloadAll(true)">刷新</van-button>
        </div>
      </div>

      <div class="hero-metrics" v-if="overviewCards.length">
        <div class="hero-metric">
          <div class="hero-metric-label">我的酒店</div>
          <div class="hero-metric-value">{{ stats.monitorCount }}</div>
        </div>
        <div class="hero-metric">
          <div class="hero-metric-label">重点关注</div>
          <div class="hero-metric-value">{{ stats.urgentCount }}</div>
        </div>
        <div class="hero-metric">
          <div class="hero-metric-label">机会酒店</div>
          <div class="hero-metric-value">{{ stats.opportunityCount }}</div>
        </div>
      </div>
    </div>

    <div class="card" v-if="loading && !overviewCards.length">
      <van-skeleton title :row="7" />
    </div>

    <template v-else-if="overviewCards.length">
      <div class="overview-hint">{{ overviewSubtitle }}</div>

      <div class="overview-list">
        <div
          v-for="item in overviewCards"
          :key="item.hotelId"
          class="overview-card"
          :class="[`theme-${item.level}`]"
          @click="goAiDetail(item.hotelId)"
        >
          <div class="overview-top">
            <div class="overview-title-wrap">
              <div class="overview-name">{{ item.hotelName }}</div>
              <div class="overview-meta">{{ item.scopeLabel || 'AI建议' }} · {{ item.generatedAtText || '刚刚生成' }}</div>
            </div>
            <div class="overview-top-actions">
              <van-tag :type="tagType(item.level)">{{ item.levelText }}</van-tag>
              <van-button size="mini" plain type="primary" :loading="refreshingHotelId === item.hotelId" @click.stop="rescrape(item.hotelId)">补采</van-button>
            </div>
          </div>

          <div class="overview-summary">{{ shorten(item.headline, 42) }}</div>

          <div class="brief-line" v-if="item.executionChecklist?.length">
            <span class="brief-label">今日动作</span>
            <span class="brief-value clamp-1">{{ shorten(item.executionChecklist[0].title ? `${item.executionChecklist[0].title}：${item.executionChecklist[0].action}` : item.executionChecklist[0].action, 48) }}</span>
          </div>
          <div class="brief-line risk" v-if="item.risks?.length">
            <span class="brief-label">风险提醒</span>
            <span class="brief-value clamp-1">{{ shorten(item.risks[0], 40) }}</span>
          </div>

          <div class="overview-footer">
            <div class="overview-flags">
              <span class="flag-pill">{{ item.directionText }}</span>
              <span class="flag-pill">{{ item.inventoryText }}</span>
            </div>
            <span class="overview-enter">查看 AI 详情</span>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="card">
      <van-empty description="还没有添加酒店，请先添加酒店开始监控" />
      <van-button block type="primary" style="margin-top:12px;" @click="goSearch">添加我的酒店</van-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'vant'
import { getAiAdviceOverview } from '../services/aiAdvice'
import { triggerRefresh } from '../services/monitor'

const router = useRouter()
const loading = ref(false)
const refreshingHotelId = ref('')
const overviewCards = ref<any[]>([])
const stats = reactive({ monitorCount: 0, urgentCount: 0, opportunityCount: 0 })
const plan = reactive<any>({
  code: 'free',
  rank: 0,
  label: '免费版',
  permissions: {
    canSwitchHotel: false,
    canSeeFullDetail: false,
    canSeeAllOverview: false,
    overviewLimit: 1,
  },
})

const planLabel = computed(() => String(plan.label || '免费版'))
const overviewSubtitle = computed(() => {
  if (plan.code === 'enterprise') return '先扫摘要、动作和风险，再点进详情。'
  if (plan.code === 'pro' || plan.code === 'api') return '每家酒店先看一句结论，再决定要不要展开看。'
  return '先看动作和提醒，再进详情。'
})

function tagType(level: string) {
  if (level === 'danger') return 'danger'
  if (level === 'warning') return 'warning'
  if (level === 'success') return 'success'
  return 'primary'
}

function shorten(text: string, max = 48) {
  const raw = String(text || '').trim()
  if (!raw) return ''
  return raw.length > max ? `${raw.slice(0, max)}…` : raw
}

async function reloadAll(force = false) {
  loading.value = true
  try {
    const res = await getAiAdviceOverview(force)
    Object.assign(plan, res?.plan || {})
    Object.assign(stats, res?.stats || {})
    overviewCards.value = Array.isArray(res?.cards) ? res.cards : []
  } catch (e: any) {
    showToast(e.message || 'AI建议加载失败')
  } finally {
    loading.value = false
  }
}

function goAiDetail(hotelId: string) {
  router.push(`/analytics/${hotelId}`)
}

async function rescrape(hotelId: string) {
  if (refreshingHotelId.value) return
  refreshingHotelId.value = hotelId
  try {
    await triggerRefresh(hotelId)
    showToast('已触发补采，稍后刷新建议')
  } catch (e: any) {
    showToast(e.message || '补采失败')
  } finally {
    refreshingHotelId.value = ''
  }
}

function goHotelDetail(hotelId: string) {
  router.push(`/hotel/${hotelId}`)
}

function goSearch() {
  router.push('/search')
}

function goUpgrade() {
  router.push('/orders')
}

onMounted(async () => {
  try {
    await reloadAll(false)
  } catch (e: any) {
    showToast(e.message || '加载失败')
  }
})
</script>

<style scoped>
.ai-page { padding-bottom: 70px; }
.title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.hero-actions { display: flex; align-items: center; gap: 8px; }
.hero-card { background: linear-gradient(180deg, #f7fbff 0%, #ffffff 100%); }
.hero-sub { margin-top: 6px; font-size: 12px; color: #666; line-height: 1.6; }
.hero-metrics { margin-top: 14px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.hero-metric { background: rgba(255,255,255,0.9); border: 1px solid #edf2f8; border-radius: 12px; padding: 10px; }
.hero-metric-label { font-size: 11px; color: #999; }
.hero-metric-value { margin-top: 4px; font-size: 18px; font-weight: 700; color: #222; }
.overview-hint { margin: 0 0 10px; font-size: 12px; color: #888; }
.overview-list { display: flex; flex-direction: column; gap: 10px; }
.overview-card { padding: 12px; border-radius: 14px; border: 1px solid #edf0f3; background: #fff; cursor: pointer; min-height: 144px; display: flex; flex-direction: column; justify-content: space-between; }
.overview-card.theme-danger { background: linear-gradient(180deg, #fff6f6 0%, #ffffff 100%); border-color: #ffd9d9; }
.overview-card.theme-warning { background: linear-gradient(180deg, #fffaf1 0%, #ffffff 100%); border-color: #ffe4b5; }
.overview-card.theme-success { background: linear-gradient(180deg, #f4fff6 0%, #ffffff 100%); border-color: #d7f0dc; }
.overview-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.overview-title-wrap { min-width: 0; flex: 1; }
.overview-top-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.overview-name { font-size: 15px; font-weight: 700; color: #222; line-height: 1.4; }
.overview-meta { margin-top: 3px; font-size: 11px; color: #999; }
.overview-summary { margin-top: 8px; font-size: 13px; line-height: 1.6; color: #333; font-weight: 600; }
.brief-line { margin-top: 8px; display: flex; gap: 8px; align-items: flex-start; font-size: 12px; line-height: 1.6; color: #334155; }
.brief-line.risk { color: #a13a3a; }
.brief-label { flex-shrink: 0; color: #8a94a6; }
.brief-value { min-width: 0; }
.clamp-1 { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.overview-flags { display: flex; gap: 8px; flex-wrap: wrap; }
.flag-pill { display: inline-flex; align-items: center; padding: 4px 8px; border-radius: 999px; background: #f5f6f7; color: #666; font-size: 11px; }
.overview-footer { margin-top: 10px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.overview-enter { font-size: 12px; color: #409eff; }
</style>
