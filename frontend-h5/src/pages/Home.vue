<template>
  <div class="page">
    <div class="card home-hero" style="margin-bottom:12px;">
      <div class="hero-kicker">HOTEL OPS SIGNAL DESK</div>
      <div class="hero-layout">
        <div class="hero-copy">
          <div class="title">HotelRadar</div>
          <div class="hero-sub">监控、预警、分析都从这里开始。先看重点，再决定今天先处理哪家酒店。</div>
          <div class="stats-bar">
            <div class="stat-item pending">
              <span class="stat-num">{{ alerts.pendingCount }}</span>
              <span class="stat-label">待处理</span>
            </div>
            <div class="stat-item">
              <span class="stat-num">{{ alerts.unreadCount }}</span>
              <span class="stat-label">未读</span>
            </div>
            <div class="stat-item">
              <span class="stat-num">{{ list.length }}</span>
              <span class="stat-label">监控</span>
            </div>
          </div>
        </div>

        <div class="search-box">
          <div class="provider-row">
            <div class="provider-label">集团</div>
            <van-radio-group v-model="providerId" direction="horizontal">
              <van-radio name="jinjiang">锦江</van-radio>
              <van-radio name="huazhu">华住</van-radio>
            </van-radio-group>
          </div>
          <van-field v-model="city" placeholder="城市" clearable />
          <van-field v-model="q" :placeholder="keywordPlaceholder" clearable />
          <div class="search-actions">
            <van-button type="primary" block @click="goSearch">去搜索</van-button>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="title-row">
        <div class="title">我的酒店</div>
        <van-button size="small" plain type="primary" @click="router.push('/monitors')">查看全部</van-button>
      </div>
      <van-skeleton v-if="loading" title :row="3" />
      <van-empty v-else-if="list.length===0" description="还没有认领酒店，先认领你的酒店开始监控" />
      <van-cell-group v-else>
        <van-cell v-for="item in list.slice(0, 8)" :key="item.hotelId"
          :title="item.name" :label="`${providerLabel(item.providerId)} · ${item.city || item.brand || ''}`"
          is-link @click="goDetail(item)" />
      </van-cell-group>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'vant'
import { getAlertSummary } from '../services/alerts'
import { getMonitorList } from '../services/hotels'

const router = useRouter()
const list = ref<any[]>([])
const loading = ref(true)
const providerId = ref('')
const q = ref('')
const city = ref('')
const alerts = ref({ unreadCount: 0, pendingCount: 0 })


const keywordPlaceholder = computed(() => (
  providerId.value === 'huazhu' ? '优先输入酒店全称，也支持商圈/地标' : '酒店官网店名全称'
))

function providerLabel(providerId?: string) {
  return providerId === 'huazhu' ? '华住' : '锦江'
}

const load = async () => {
  loading.value = true
  try {
    const [monitors, alertResp] = await Promise.all([
      getMonitorList(),
      getAlertSummary().catch(() => ({ unreadCount: 0, pendingCount: 0 })),
    ])
    list.value = Array.isArray(monitors) ? monitors : []
    alerts.value = {
      unreadCount: Number(alertResp?.unreadCount || 0),
      pendingCount: Number(alertResp?.pendingCount || 0),
    }
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

const goSearch = () => {
  if (!providerId.value.trim()) return showToast('请先选择集团')
  if (!q.value.trim()) return showToast('请输入关键词')
  if (!city.value.trim()) return showToast('请选择城市')
  router.push({ path: '/search', query: { providerId: providerId.value.trim(), q: q.value.trim(), city: city.value.trim() } })
}

const goDetail = (item: any) => router.push(`/hotel/${item.hotelId}`)

onMounted(load)
</script>

<style scoped>
.home-hero { overflow: hidden; }
.hero-kicker { position: relative; z-index: 1; display: inline-flex; padding: 5px 10px; border-radius: 999px; font-size: 11px; letter-spacing: 0.16em; color: var(--accent-secondary); background: rgba(25, 137, 250, 0.08); }
.hero-layout { position: relative; z-index: 1; display: grid; gap: 14px; margin-top: 12px; }
.hero-copy { display: grid; gap: 10px; }
.hero-sub { color: var(--text-muted); margin: 0; line-height: 1.7; }
.hero-signal-strip { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 4px; }
.signal-chip { border-radius: 14px; padding: 10px; background: var(--surface-elevated); border: 1px solid var(--surface-border); display: flex; flex-direction: column; gap: 6px; }
.signal-chip span { font-size: 11px; color: var(--text-soft); }
.signal-chip strong { font-size: 18px; color: var(--text-strong); font-family: var(--font-display); }

/* 统计条（与预警页面一致）*/
.stats-bar {
  display: flex;
  gap: 8px;
  margin: 8px 0;
}
.stat-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 6px;
  background: #f7f8fa;
  border-radius: 10px;
}
.stat-item.pending {
  background: #fff2f0;
}
.stat-item.pending .stat-num {
  color: #cf1322;
}
.stat-num {
  font-size: 18px;
  font-weight: 700;
  color: #222;
}
.stat-label {
  font-size: 11px;
  color: #888;
  margin-top: 2px;
}
.search-box { position: relative; z-index: 1; display: grid; gap: 8px; padding: 12px; border-radius: 16px; background: rgba(255, 255, 255, 0.56); border: 1px solid var(--surface-border); }
.provider-row { display:flex; align-items:center; gap:12px; }
.provider-label { color: var(--text-muted); font-size:13px; flex-shrink:0; }
.search-actions { margin-top: 4px; }

.overview-value { font-size: 22px; font-weight: 700; color: var(--text-strong); font-family: var(--font-display); }
.overview-label { margin-top: 4px; font-size: 12px; color: var(--text-muted); }
.title-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }

:global(:root[data-ui-theme='editorial']) .hero-kicker {
  background: rgba(140, 79, 34, 0.1);
}

:global(:root[data-ui-theme='editorial']) .home-hero {
  background:
    linear-gradient(145deg, rgba(255, 247, 234, 0.9), rgba(255, 252, 246, 0.68)),
    repeating-linear-gradient(90deg, rgba(140, 79, 34, 0.04) 0, rgba(140, 79, 34, 0.04) 1px, transparent 1px, transparent 22px);
}

:global(:root[data-ui-theme='editorial']) .search-box {
  background: rgba(255, 251, 245, 0.72);
}

@media (max-width: 680px) {
  .hero-signal-strip { grid-template-columns: 1fr; }
}
</style>
