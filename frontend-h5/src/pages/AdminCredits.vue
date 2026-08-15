<template>
  <div class="page">
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">申请总数</div>
        <div class="stat-value">{{ summary.total }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">待处理</div>
        <div class="stat-value">{{ summary.pending }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">本月通过</div>
        <div class="stat-value">{{ summary.monthApprovedCount }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">本月到账积分</div>
        <div class="stat-value">{{ summary.monthApprovedPoints }}</div>
      </div>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title">积分充值管理</div>
      <div class="sub-text">支持两种动作：审核用户充值申请，或直接手动给用户充值/赠送积分。</div>
      <div class="manual-card">
        <div class="manual-title">直接手动充值 / 赠送</div>
        <div class="filter-row">
          <van-field v-model="userKeyword" placeholder="搜索昵称 / 用户名 / 邮箱" />
          <van-button type="primary" size="small" :loading="userSearchLoading" @click="searchUsers">搜索用户</van-button>
        </div>
        <div v-if="userOptions.length" class="user-pick-list">
          <button
            v-for="item in userOptions"
            :key="item.id"
            type="button"
            class="user-pick"
            :class="{ active: manualForm.userId === item.id }"
            @click="selectUser(item)"
          >
            <span>{{ item.nickname || item.username || '-' }}</span>
            <small>{{ item.email || item.username || item.id }}</small>
          </button>
        </div>
        <div v-if="manualSelectedLabel" class="selected-user">已选择：{{ manualSelectedLabel }}</div>
        <div class="filter-row">
          <select v-model="manualForm.bucket" class="plain-select">
            <option value="paid">充值积分</option>
            <option value="bonus">赠送积分</option>
          </select>
          <van-field v-model="manualForm.points" type="number" placeholder="积分数量" />
        </div>
        <van-field v-model="manualForm.note" type="textarea" rows="2" maxlength="80" show-word-limit placeholder="备注，例如：线下到账 / 补偿积分" />
        <div class="manual-actions">
          <van-button type="primary" block :loading="manualSaving" @click="submitManualRecharge">确认发放</van-button>
        </div>
      </div>
      <div class="filter-row">
        <select v-model="status" class="plain-select">
          <option value="">全部状态</option>
          <option value="pending">待处理</option>
          <option value="approved">已通过</option>
          <option value="rejected">已拒绝</option>
          <option value="cancelled">已取消</option>
        </select>
        <van-field v-model="q" placeholder="搜索申请单号/用户" />
        <van-button type="primary" size="small" @click="search">查询</van-button>
      </div>
    </div>

    <div class="card">
      <van-skeleton v-if="loading" title :row="4" />
      <van-empty v-else-if="requests.length === 0" description="暂无充值申请" />

      <div v-else class="request-list">
        <div v-for="item in requests" :key="item.id" class="request-card">
          <div class="request-head">
            <div class="request-no">{{ item.requestNo }}</div>
            <div class="request-status">{{ statusText(item.status) }}</div>
          </div>
          <div class="request-line">{{ item.nickname || item.username || '-' }} · {{ item.email || item.userId || '-' }}</div>
          <div class="request-line">{{ item.points || 0 }} 积分 · {{ channelText(item.channel) }}</div>
          <div class="request-line">申请 {{ formatTime(item.createdAt) }} · 处理 {{ formatTime(item.processedAt) }}</div>
          <div v-if="item.note" class="request-line">用户备注：{{ item.note }}</div>
          <div v-if="item.adminNote" class="request-line">处理备注：{{ item.adminNote }}</div>
          <div v-if="item.status === 'pending'" class="ops">
            <van-button size="small" type="success" @click="openReview(item, 'approve')">通过</van-button>
            <van-button size="small" type="danger" plain @click="openReview(item, 'reject')">拒绝</van-button>
          </div>
        </div>
      </div>

      <div class="pager-row">
        <van-button size="small" :disabled="page <= 1 || loading" @click="prevPage">上一页</van-button>
        <div class="pager-text">第 {{ page }} / {{ totalPages }} 页</div>
        <van-button size="small" :disabled="page >= totalPages || loading" @click="nextPage">下一页</van-button>
      </div>
    </div>

    <van-popup v-model:show="reviewVisible" round position="bottom" :style="{ padding: '16px 16px 24px', minHeight: '240px' }">
      <div class="popup-title">{{ reviewAction === 'approve' ? '通过充值申请' : '拒绝充值申请' }}</div>
      <div class="popup-sub">{{ currentRequest?.requestNo || '-' }} · {{ currentRequest?.points || 0 }} 积分</div>
      <van-field
        v-model="reviewNote"
        label="备注"
        type="textarea"
        rows="3"
        maxlength="120"
        show-word-limit
        :placeholder="reviewAction === 'approve' ? '可填写到账说明' : '请填写拒绝原因'"
      />
      <div class="popup-actions">
        <van-button block @click="reviewVisible = false">取消</van-button>
        <van-button :type="reviewAction === 'approve' ? 'success' : 'danger'" block :loading="reviewing" @click="submitReview">
          {{ reviewAction === 'approve' ? '确认通过并充值' : '确认拒绝' }}
        </van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { getAdminCreditRecharges, getUsers, grantUserCredits, reviewAdminCreditRecharge } from '../services/admin'

const loading = ref(false)
const reviewing = ref(false)
const userSearchLoading = ref(false)
const manualSaving = ref(false)
const q = ref('')
const status = ref('')
const page = ref(1)
const limit = ref(10)
const total = ref(0)
const requests = ref<any[]>([])
const userKeyword = ref('')
const userOptions = ref<any[]>([])
const summary = ref({
  total: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
  cancelled: 0,
  monthApprovedCount: 0,
  monthApprovedPoints: 0,
})

const reviewVisible = ref(false)
const reviewAction = ref<'approve' | 'reject'>('approve')
const currentRequest = ref<any>(null)
const reviewNote = ref('')
const manualForm = ref({
  userId: '',
  bucket: 'paid',
  points: '100',
  note: '',
})

const totalPages = computed(() => Math.max(1, Math.ceil((total.value || 0) / (limit.value || 10))))
const manualSelectedLabel = computed(() => {
  const selected = userOptions.value.find((item) => item.id === manualForm.value.userId)
  if (!selected) return ''
  return `${selected.nickname || selected.username || '-'} / ${selected.email || selected.username || selected.id}`
})

function statusText(value: string) {
  return {
    pending: '待处理',
    approved: '已通过',
    rejected: '已拒绝',
    cancelled: '已取消',
  }[value] || value || '-'
}

function channelText(value: string) {
  return {
    manual: '人工确认',
    wechat: '微信预留',
    alipay: '支付宝预留',
  }[value] || value || '-'
}

function formatTime(value: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

async function searchUsers() {
  const keyword = String(userKeyword.value || '').trim()
  if (!keyword) {
    userOptions.value = []
    showToast('请输入搜索关键词')
    return
  }
  userSearchLoading.value = true
  try {
    const res = await getUsers({ q: keyword, page: 1, limit: 8 })
    userOptions.value = res.users || []
    if (!userOptions.value.length) showToast('未找到匹配用户')
  } catch (e: any) {
    showToast(e.message || '搜索失败')
  } finally {
    userSearchLoading.value = false
  }
}

function selectUser(item: any) {
  manualForm.value.userId = item.id
}

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    const res = await getAdminCreditRecharges({
      page: page.value,
      limit: limit.value,
      status: status.value || undefined,
      q: q.value || undefined,
    })
    requests.value = res.requests || []
    total.value = Number(res.total || 0)
    summary.value = {
      total: Number(res.summary?.total || 0),
      pending: Number(res.summary?.pending || 0),
      approved: Number(res.summary?.approved || 0),
      rejected: Number(res.summary?.rejected || 0),
      cancelled: Number(res.summary?.cancelled || 0),
      monthApprovedCount: Number(res.summary?.monthApprovedCount || 0),
      monthApprovedPoints: Number(res.summary?.monthApprovedPoints || 0),
    }
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

async function search() {
  page.value = 1
  await load()
}

function openReview(item: any, action: 'approve' | 'reject') {
  currentRequest.value = item
  reviewAction.value = action
  reviewNote.value = ''
  reviewVisible.value = true
}

async function submitReview() {
  if (!currentRequest.value?.id) return
  if (reviewAction.value === 'reject' && !String(reviewNote.value || '').trim()) {
    showToast('拒绝时请填写原因')
    return
  }
  reviewing.value = true
  try {
    const res = await reviewAdminCreditRecharge(currentRequest.value.id, {
      action: reviewAction.value,
      adminNote: reviewNote.value,
    })
    showToast(res?.message || '处理成功')
    reviewVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e.message || '处理失败')
  } finally {
    reviewing.value = false
  }
}

async function submitManualRecharge() {
  const points = Number(manualForm.value.points || 0)
  if (!manualForm.value.userId) {
    showToast('请先搜索并选择用户')
    return
  }
  if (!Number.isFinite(points) || points <= 0) {
    showToast('积分数量必须大于 0')
    return
  }

  manualSaving.value = true
  try {
    const res = await grantUserCredits(manualForm.value.userId, {
      points,
      bucket: manualForm.value.bucket as 'paid' | 'bonus',
      note: manualForm.value.note,
    })
    showToast(res?.message || '积分已发放')
    manualForm.value = {
      userId: '',
      bucket: 'paid',
      points: '100',
      note: '',
    }
    userKeyword.value = ''
    userOptions.value = []
    await load()
  } catch (e: any) {
    showToast(e.message || '发放失败')
  } finally {
    manualSaving.value = false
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
.stats-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:10px; margin-bottom:12px; }
.stat-card { background:#fff; border-radius:12px; padding:12px; box-shadow:0 6px 18px rgba(15, 23, 42, 0.06); }
.stat-label { font-size:12px; color:#888; }
.stat-value { margin-top:4px; font-size:20px; font-weight:700; color:#222; }
.sub-text { margin-top:6px; font-size:12px; color:#888; line-height:1.6; }
.manual-card { margin-top:12px; padding:12px; border:1px solid #eee; border-radius:12px; background:#fafcff; }
.manual-title { font-size:13px; font-weight:700; color:#222; margin-bottom:10px; }
.filter-row { display:flex; flex-direction:column; gap:8px; margin-top:10px; }
.plain-select { width:100%; border:1px solid #ddd; border-radius:8px; padding:8px; background:#fff; }
.user-pick-list { display:flex; flex-direction:column; gap:8px; margin-top:10px; }
.user-pick { display:flex; flex-direction:column; align-items:flex-start; gap:4px; width:100%; padding:10px; border:1px solid #e5e7eb; border-radius:10px; background:#fff; color:#222; text-align:left; }
.user-pick.active { border-color:#1989fa; background:#eef6ff; }
.user-pick small { color:#888; font-size:11px; line-height:1.4; }
.selected-user { margin-top:10px; font-size:12px; color:#1989fa; }
.manual-actions { margin-top:12px; }
.request-list { display:flex; flex-direction:column; gap:12px; }
.request-card { border-bottom:1px solid #f2f3f5; padding-bottom:12px; }
.request-head { display:flex; justify-content:space-between; align-items:center; gap:8px; }
.request-no { font-size:14px; font-weight:700; color:#222; word-break:break-all; }
.request-status { font-size:12px; color:#1989fa; }
.request-line { margin-top:6px; font-size:12px; color:#666; line-height:1.5; }
.ops { margin-top:10px; display:flex; gap:8px; }
.pager-row { margin-top:12px; display:flex; align-items:center; justify-content:space-between; gap:8px; }
.pager-text { font-size:12px; color:#888; }
.popup-title { font-size:16px; font-weight:700; margin-bottom:6px; }
.popup-sub { margin-bottom:12px; font-size:12px; color:#888; }
.popup-actions { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:16px; }
</style>
