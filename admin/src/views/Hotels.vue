<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>全局酒店监控 <el-tag size="small" type="info">共 {{ total }} 家</el-tag></span>
          <div class="toolbar-row">
            <el-input v-model="keyword" placeholder="搜酒店名 / hotelId / 城市 / 品牌" clearable style="width:240px" @keyup.enter="handleFilterChange" />
            <el-input v-model="city" placeholder="城市筛选" clearable style="width:120px" @keyup.enter="handleFilterChange" />
            <el-select v-model="active" placeholder="状态" clearable style="width:120px" @change="handleFilterChange">
              <el-option label="活跃监控" value="active" />
              <el-option label="已暂停" value="paused" />
            </el-select>
            <el-button type="primary" @click="handleFilterChange" :loading="loading"><el-icon><Search /></el-icon> 查询</el-button>
            <el-button @click="loadHotels" :loading="loading"><el-icon><Refresh /></el-icon></el-button>
          </div>
        </div>
      </template>

      <el-table :data="hotels" v-loading="loading" size="small" border stripe table-layout="auto">
        <el-table-column label="酒店" min-width="220">
          <template #default="{ row }">
            <div class="hotel-main">{{ row.name || row.hotelId }}</div>
            <div class="sub-text">{{ providerLabel(row.providerId) }} · {{ row.hotelId }} · {{ row.brand || '-' }} · {{ row.city || '-' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="订阅情况" width="110" align="center">
          <template #default="{ row }">
            <div>{{ row.activeMonitorCount }} / {{ row.monitorCount }}</div>
            <div class="sub-text">活跃 / 总订阅</div>
          </template>
        </el-table-column>
        <el-table-column label="最新价格" width="90">
          <template #default="{ row }">{{ row.lastPrice ? `¥${row.lastPrice}` : '-' }}</template>
        </el-table-column>
        <el-table-column label="售罄率" width="90">
          <template #default="{ row }">{{ row.soldOutRate != null ? `${row.soldOutRate}%` : '-' }}</template>
        </el-table-column>
        <el-table-column label="最近采集" width="170">
          <template #default="{ row }">{{ fmt(row.lastUpdate) }}</template>
        </el-table-column>
        <el-table-column label="最近任务" width="120">
          <template #default="{ row }">
            <el-tag v-if="row.latestJobStatus" :type="jobTagType(row.latestJobStatus)" size="small">{{ row.latestJobStatus }}</el-tag>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" link @click="openSubscribers(row)">订阅用户</el-button>
            <el-divider direction="vertical" />
            <el-button size="small" type="success" link @click="handleRefresh(row)" :loading="refreshingHotelId === row.hotelId">刷新</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <div class="table-summary">这里展示的是所有用户“我的酒店”（监控项）的全局聚合视图。</div>
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50]"
          :total="total"
          layout="total, sizes, prev, pager, next"
          @current-change="loadHotels"
          @size-change="handlePageSizeChange"
        />
      </div>
    </el-card>

    <el-drawer v-model="subscriberVisible" title="订阅用户列表" size="45%" destroy-on-close>
      <div v-loading="subscriberLoading">
        <div class="drawer-title" v-if="currentHotel">{{ currentHotel.name || currentHotel.hotelId }}（{{ providerLabel(currentHotel.providerId) }} · {{ currentHotel.hotelId }}）</div>
        <el-table :data="subscribers" size="small" border stripe table-layout="auto">
          <el-table-column label="用户" min-width="160">
            <template #default="{ row }">
              <div>{{ row.nickname || row.username || row.openid || row.userId }}</div>
              <div class="sub-text">{{ row.openid || row.username || '-' }}</div>
            </template>
          </el-table-column>
          <el-table-column label="角色/套餐" width="130">
            <template #default="{ row }">
              <div>{{ row.role || '-' }}</div>
              <div class="sub-text">{{ row.plan || '-' }}</div>
            </template>
          </el-table-column>
          <el-table-column label="启用状态" width="110">
            <template #default="{ row }">
              <el-tag :type="row.userActive ? 'success' : 'info'" size="small">用户{{ row.userActive ? '启用' : '停用' }}</el-tag>
              <div style="margin-top:6px"><el-tag :type="row.isActive ? 'success' : 'warning'" size="small">监控{{ row.isActive ? '活跃' : '暂停' }}</el-tag></div>
            </template>
          </el-table-column>
          <el-table-column label="竞争圈" width="80" align="center">
            <template #default="{ row }">{{ row.competitorCount }}</template>
          </el-table-column>
          <el-table-column label="添加时间" width="170">
            <template #default="{ row }">{{ fmt(row.addedAt) }}</template>
          </el-table-column>
        </el-table>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { getAdminMonitors, getAdminMonitorSubscribers, triggerAdminMonitorRefresh } from '../api/admin'

const loading = ref(false)
const subscriberLoading = ref(false)
const subscriberVisible = ref(false)
const refreshingHotelId = ref('')
const hotels = ref([])
const subscribers = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const keyword = ref('')
const city = ref('')
const active = ref('')
const currentHotel = ref(null)

const fmt = (v) => (v ? new Date(v).toLocaleString('zh-CN') : '-')
const jobTagType = (status) => ({ queued: 'info', running: 'warning', success: 'success', failed: 'danger' }[status] || 'info')
// 供应商标签：与后端 providerCatalog.mjs 对齐（jinjiang/huazhu/ctrip）；存量无前缀旧数据兑底锦江
const PROVIDER_LABELS = { jinjiang: '锦江', huazhu: '华住', ctrip: '携程' }
const providerLabel = (providerId) => PROVIDER_LABELS[String(providerId || '').trim()] || '锦江'

async function loadHotels() {
  loading.value = true
  try {
    const res = await getAdminMonitors({
      page: page.value,
      limit: pageSize.value,
      q: keyword.value || undefined,
      city: city.value || undefined,
      active: active.value || undefined,
    })
    hotels.value = res.list || []
    total.value = Number(res.total || 0)
  } catch (e) {
    ElMessage.error('获取全局我的酒店（监控项）失败')
  } finally {
    loading.value = false
  }
}

function handleFilterChange() {
  page.value = 1
  loadHotels()
}

function handlePageSizeChange() {
  page.value = 1
  loadHotels()
}

async function openSubscribers(row) {
  currentHotel.value = row
  subscriberVisible.value = true
  subscriberLoading.value = true
  try {
    const res = await getAdminMonitorSubscribers(row.hotelId)
    subscribers.value = res.subscribers || []
  } catch (e) {
    ElMessage.error('获取订阅用户失败')
  } finally {
    subscriberLoading.value = false
  }
}

async function handleRefresh(row) {
  refreshingHotelId.value = row.hotelId
  try {
    const res = await triggerAdminMonitorRefresh(row.hotelId)
    ElMessage.success(`已触发 ${res.subscriberCount || 0} 个订阅用户共享刷新`)
    await loadHotels()
  } catch (e) {
    ElMessage.error(e?.error || '触发刷新失败')
  } finally {
    refreshingHotelId.value = ''
  }
}

onMounted(loadHotels)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; gap:12px; font-weight:600; }
.toolbar-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.hotel-main { font-weight: 600; }
.sub-text { font-size: 12px; color: #909399; margin-top: 4px; }
.table-footer { margin-top:16px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.table-summary { font-size:12px; color:#909399; }
.drawer-title { font-weight:600; margin-bottom:12px; }
</style>
