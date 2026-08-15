<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>积分订单管理</span>
          <el-button @click="loadOrders" :loading="loading" size="small"><el-icon><Refresh /></el-icon></el-button>
        </div>
      </template>

      <el-row :gutter="16" style="margin-bottom:20px">
        <el-col :span="6"><el-statistic title="积分订单总数" :value="summary.total" /></el-col>
        <el-col :span="6"><el-statistic title="已生效" :value="summary.paid" /></el-col>
        <el-col :span="6"><el-statistic title="本月积分消费" :value="summary.monthPoints" /></el-col>
        <el-col :span="6"><el-statistic title="已取消/退款" :value="summary.cancelled + summary.refunded" /></el-col>
      </el-row>

      <el-table :data="orders" v-loading="loading" size="small" border stripe table-layout="auto">
        <el-table-column prop="orderNo" label="订单号" min-width="220" show-overflow-tooltip />
        <el-table-column label="用户" min-width="180">
          <template #default="{ row }">
            <div>{{ row.nickname || row.username || '-' }}</div>
            <div class="sub-text">{{ row.email || row.userId || '-' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="套餐" width="100">
          <template #default="{ row }">
            <el-tag :type="planType(row.productCode)">{{ planLabel(row.productCode) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="时长" width="80" align="center">
          <template #default="{ row }">{{ row.months || 1 }}月</template>
        </el-table-column>
        <el-table-column label="积分成本" width="120">
          <template #default="{ row }">
            <span style="font-weight:600;color:#e6a23c">{{ row.pointsCost || 0 }}</span>
          </template>
        </el-table-column>
        <el-table-column label="扣减构成" width="120">
          <template #default="{ row }">
            <div>充 {{ row.paidUsed || 0 }}</div>
            <div class="sub-text">赠 {{ row.bonusUsed || 0 }}</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)">{{ statusLabel(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="180">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</template>
        </el-table-column>
        <el-table-column label="生效时间" width="180">
          <template #default="{ row }">
            {{ row.activatedAt ? new Date(row.activatedAt).toLocaleString('zh-CN') : '-' }}
          </template>
        </el-table-column>
        <el-table-column label="到期时间" width="180">
          <template #default="{ row }">{{ row.activatedUntil ? new Date(row.activatedUntil).toLocaleString('zh-CN') : '-' }}</template>
        </el-table-column>
        <el-table-column label="说明" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.manualRefundRequired ? '退款需人工确认' : (row.note || '-') }}
          </template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <div class="table-summary">当前展示积分订单；旧现金订单本月历史收入 ¥{{ legacyCashRevenueText }}，仅保留兼容口径。</div>
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50]"
          :total="total"
          layout="total, sizes, prev, pager, next"
          @current-change="loadOrders"
          @size-change="handlePageSizeChange"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { getCreditOrders } from '../api/admin'

const loading = ref(false)
const orders = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const summary = ref({
  total: 0,
  paid: 0,
  pending: 0,
  refunded: 0,
  cancelled: 0,
  monthPoints: 0,
  legacyCashRevenueYuan: 0,
})

const legacyCashRevenueText = computed(() => Number(summary.value.legacyCashRevenueYuan || 0).toFixed(2))

function statusLabel(s) { return { paid: '已生效', pending: '待处理', refunded: '已退款', cancelled: '已取消' }[s] || s }
function statusType(s) { return { paid: 'success', pending: 'warning', refunded: 'info', cancelled: 'danger' }[s] || '' }
function planLabel(plan) { return { pro: '专业版', enterprise: '企业版', free: '免费版', api: 'API版' }[plan] || plan || '-' }
function planType(plan) { return { enterprise: 'danger', pro: 'warning', api: 'success', free: 'info' }[plan] || '' }

async function loadOrders() {
  loading.value = true
  try {
    const res = await getCreditOrders({ page: page.value, limit: pageSize.value })
    orders.value = res.orders || []
    total.value = Number(res.total || orders.value.length || 0)
    summary.value = {
      total: Number(res.summary?.total || 0),
      paid: Number(res.summary?.paid || 0),
      pending: Number(res.summary?.pending || 0),
      refunded: Number(res.summary?.refunded || 0),
      cancelled: Number(res.summary?.cancelled || 0),
      monthPoints: Number(res.summary?.monthPoints || 0),
      legacyCashRevenueYuan: Number(res.summary?.legacyCashRevenueYuan || 0),
    }
  } catch (e) {
    ElMessage.error('获取订单失败')
  } finally { loading.value = false }
}

function handlePageSizeChange() {
  page.value = 1
  loadOrders()
}

onMounted(loadOrders)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
.table-footer { margin-top:16px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.table-summary { font-size:12px; color:#909399; }
</style>
