<template>
  <div class="page">
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">积分订单总数</div>
        <div class="stat-value">{{ summary.total }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">已生效</div>
        <div class="stat-value">{{ summary.paid }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">本月积分消费</div>
        <div class="stat-value">{{ summary.monthPoints }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">取消/退款</div>
        <div class="stat-value">{{ summary.cancelled + summary.refunded }}</div>
      </div>
    </div>

    <div class="card">
      <div class="title-row">
        <div>
          <div class="title">积分订单管理</div>
          <div class="sub">当前以积分订单为主链，旧现金订单只保留历史兼容口径。</div>
        </div>
        <van-button size="small" type="primary" :loading="loading" @click="load">刷新</van-button>
      </div>

      <van-skeleton v-if="loading && orders.length === 0" title :row="4" />
      <van-empty v-else-if="!loading && orders.length === 0" description="暂无积分订单" />

      <div v-else class="order-list">
        <div v-for="order in orders" :key="order.id" class="order-row">
          <div class="order-main">
            <div class="order-name">{{ order.orderNo }}</div>
            <div class="order-sub">{{ order.nickname || order.username || '-' }} · {{ order.email || order.userId || '-' }}</div>
            <div class="order-sub">{{ planText(order.productCode) }} · {{ order.months || 1 }}个月 · {{ order.pointsCost || 0 }}积分</div>
            <div class="order-sub">{{ statusText(order.status) }} · 充 {{ order.paidUsed || 0 }} / 赠 {{ order.bonusUsed || 0 }}</div>
            <div class="order-sub">创建 {{ formatTime(order.createdAt) }} · 生效 {{ formatTime(order.activatedAt) }}</div>
            <div class="order-sub">到期 {{ formatTime(order.activatedUntil) }} · {{ order.manualRefundRequired ? '退款需人工确认' : (order.note || '无备注') }}</div>
          </div>
        </div>
      </div>

      <div class="pager-row">
        <van-button size="small" :disabled="page <= 1 || loading" @click="prevPage">上一页</van-button>
        <div class="pager-text">第 {{ page }} / {{ totalPages }} 页</div>
        <van-button size="small" :disabled="page >= totalPages || loading" @click="nextPage">下一页</van-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { getAdminCreditOrders } from '../services/admin'

const orders = ref<any[]>([])
const loading = ref(false)
const page = ref(1)
const limit = ref(10)
const total = ref(0)
const summary = ref({
  total: 0,
  paid: 0,
  pending: 0,
  refunded: 0,
  cancelled: 0,
  monthPoints: 0,
})

const totalPages = computed(() => Math.max(1, Math.ceil((total.value || 0) / (limit.value || 10))))

function planText(plan: string) {
  return {
    free: '免费版',
    pro: '专业版',
    enterprise: '企业版',
    api: 'API版',
  }[plan] || plan || '套餐'
}

function statusText(status: string) {
  return {
    pending: '待处理',
    paid: '已生效',
    refunded: '已退款',
    cancelled: '已取消',
  }[status] || status || '-'
}

function formatTime(value: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    const res = await getAdminCreditOrders({ page: page.value, limit: limit.value })
    orders.value = res.orders || []
    total.value = Number(res.total || 0)
    summary.value = {
      total: Number(res.summary?.total || 0),
      paid: Number(res.summary?.paid || 0),
      pending: Number(res.summary?.pending || 0),
      refunded: Number(res.summary?.refunded || 0),
      cancelled: Number(res.summary?.cancelled || 0),
      monthPoints: Number(res.summary?.monthPoints || 0),
    }
  } catch (error: any) {
    showToast(error.message || '加载失败')
  } finally {
    loading.value = false
  }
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

onMounted(load)
</script>

<style scoped>
.stats-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.stat-card { background: #fff; border-radius: 12px; padding: 12px; box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06); }
.stat-label { font-size: 12px; color: #888; }
.stat-value { margin-top: 4px; font-size: 20px; font-weight: 700; color: #222; }
.title-row { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.sub { margin-top:4px; color:#888; font-size:12px; line-height:1.5; }
.order-list { display: flex; flex-direction: column; gap: 12px; margin-top: 12px; }
.order-row { border-bottom: 1px solid #f2f3f5; padding-bottom: 12px; }
.order-main { display: flex; flex-direction: column; gap: 6px; }
.order-name { font-size: 14px; font-weight: 700; color: #222; word-break: break-all; }
.order-sub { font-size: 12px; color: #666; line-height: 1.5; }
.pager-row { margin-top: 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pager-text { font-size: 12px; color: #888; }
</style>
