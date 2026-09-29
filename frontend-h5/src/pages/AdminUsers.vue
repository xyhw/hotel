<template>
  <div class="page">
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">总用户</div>
        <div class="stat-value">{{ total }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">启用中</div>
        <div class="stat-value">{{ enabledCount }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">付费用户</div>
        <div class="stat-value">{{ paidPlanCount }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">总监控数</div>
        <div class="stat-value">{{ pageMonitorCount }}</div>
      </div>
    </div>

    <div class="card">
      <div class="title-row">
        <div>
          <div class="title">用户管理</div>
          <div class="sub-text">第 {{ page }} / {{ totalPages }} 页，共 {{ total }} 人</div>
        </div>
        <van-button size="small" type="primary" plain :loading="loading" @click="load">刷新</van-button>
      </div>

      <van-search
        v-model="q"
        placeholder="搜索昵称 / 用户名 / 邮箱"
        shape="round"
        class="search-box"
        @search="search"
      />

      <van-skeleton v-if="loading && users.length === 0" title :row="5" />
      <van-empty v-else-if="!loading && users.length === 0" description="暂无用户" />

      <div v-else class="user-list">
        <div v-for="u in users" :key="u.id" class="user-row" @click="openUserDetail(u)">
          <div class="user-main">
            <div class="user-top">
              <div class="user-name">{{ u.nickname || u.username || '未设置' }}</div>
              <div class="tag-row">
                <van-tag :type="u.isActive ? 'success' : 'default'" size="medium">
                  {{ u.isActive ? '启用' : '停用' }}
                </van-tag>
                <van-tag :type="planTagType(u.plan)" plain size="medium">
                  {{ planText(u.plan) }}
                </van-tag>
              </div>
            </div>
            <div class="user-sub">{{ roleText(u.role) }} · {{ u.username || '无用户名' }}</div>
            <div class="user-meta">
              <span>监控 {{ u.monitorCount || 0 }}/{{ u.hotelLimit || 0 }}</span>
              <span>积分 {{ creditBalance(u) }}</span>
              <span>{{ u.wechatBound ? '微信' : '未绑微信' }}</span>
            </div>
          </div>
          <van-icon name="arrow" class="user-arrow" />
        </div>
      </div>

      <div class="pager-row">
        <van-button size="small" :disabled="page <= 1 || loading" @click="prevPage">上一页</van-button>
        <span class="pager-text">第 {{ page }} / {{ totalPages }} 页</span>
        <van-button size="small" :disabled="page >= totalPages || loading" @click="nextPage">下一页</van-button>
      </div>
    </div>

    <van-popup v-model:show="detailVisible" position="bottom" round :style="{ height: '80%' }">
      <div class="popup-wrap" v-if="detailUser">
        <div class="popup-title">{{ detailUser.nickname || detailUser.username || '用户详情' }}</div>
        <div class="popup-sub">{{ roleText(detailUser.role) }} · {{ planText(detailUser.plan) }}</div>

        <div class="detail-grid">
          <div class="detail-card">
            <div class="detail-label">监控上限</div>
            <div class="detail-value">{{ detailUser.hotelLimit || 0 }}</div>
          </div>
          <div class="detail-card">
            <div class="detail-label">活跃监控</div>
            <div class="detail-value">{{ detailMonitors.length }}</div>
          </div>
          <div class="detail-card">
            <div class="detail-label">可用积分</div>
            <div class="detail-value">{{ detailCreditSummary.totalBalance ?? 0 }}</div>
          </div>
          <div class="detail-card">
            <div class="detail-label">近7天预警</div>
            <div class="detail-value">{{ detailAlerts.length }}</div>
          </div>
        </div>

        <van-cell-group inset>
          <van-cell title="用户名" :value="detailUser.username || '-'" />
          <van-cell title="邮箱" :value="detailUser.email || '-'" />
          <van-cell title="微信" :value="detailUser.wechatBound ? '已绑定' : '未绑定'" />
          <van-cell title="注册时间" :value="formatTime(detailUser.createdAt)" />
        </van-cell-group>

        <div class="section-title">快速操作</div>
        <div class="form-row">
          <select v-model="editPlan" class="plain-select">
            <option v-for="item in planOptions.filter(i => i.value)" :key="item.value" :value="item.value">
              {{ item.text }}
            </option>
          </select>
          <select v-model="editMonths" class="plain-select" :disabled="editPlan === 'free'">
            <option v-for="item in monthOptions" :key="item.value" :value="item.value">{{ item.text }}</option>
          </select>
          <van-button type="primary" size="small" :loading="saving" @click="savePlan">保存套餐</van-button>
        </div>

        <div class="form-row" style="margin-top: 8px;">
          <select v-model="editRole" class="plain-select">
            <option v-for="item in roleOptions.filter(i => i.value)" :key="item.value" :value="item.value">
              {{ item.text }}
            </option>
          </select>
          <van-button type="primary" plain size="small" :loading="saving" @click="saveRole">保存角色</van-button>
          <van-button 
            :type="detailUser.isActive ? 'warning' : 'success'" 
            size="small" 
            :loading="saving" 
            @click="toggleActive"
          >{{ detailUser.isActive ? '停用' : '启用' }}</van-button>
        </div>

        <div class="form-row" style="margin-top: 8px;">
          <van-button 
            type="danger" 
            plain 
            size="small" 
            block
            :loading="resettingPassword" 
            @click="handleResetPassword"
          >重置密码为 123456</van-button>
        </div>

        <div class="section-title">积分操作</div>
        <div class="form-row">
          <select v-model="creditBucket" class="plain-select">
            <option value="paid">充值</option>
            <option value="bonus">赠送</option>
          </select>
          <input v-model="creditPoints" class="plain-input" inputmode="numeric" placeholder="积分数量" />
        </div>
        <input v-model="creditNote" class="plain-input" placeholder="备注（可选）" style="margin-top: 8px;" />
        <van-button type="success" size="small" style="margin-top: 8px;" :loading="saving" @click="handleGrantCredits">
          发放积分
        </van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { showToast, showConfirmDialog } from 'vant'
import { ensureAdmin } from '../services/auth'
import {
  getUsers,
  getUserDetail,
  grantUserCredits,
  updateUserPlan,
  updateUserRole,
  setUserActive,
  changeUserPassword,
} from '../services/admin'

const users = ref<any[]>([])
const loading = ref(false)
const saving = ref(false)
const resettingPassword = ref(false)
const q = ref('')
const page = ref(1)
const limit = ref(20)
const total = ref(0)

const detailVisible = ref(false)
const detailUser = ref<any>(null)
const detailMonitors = ref<any[]>([])
const detailAlerts = ref<any[]>([])
const detailCreditSummary = ref<any>({})

const editPlan = ref('free')
const editRole = ref('user')
const editMonths = ref(1)
const creditBucket = ref<'paid' | 'bonus'>('paid')
const creditPoints = ref('')
const creditNote = ref('')

const planOptions = [
  { text: '全部', value: '' },
  { text: '免费版', value: 'free' },
  { text: '专业版', value: 'pro' },
  { text: '企业版', value: 'enterprise' },
  { text: 'API版', value: 'api' },
]

const roleOptions = [
  { text: '全部', value: '' },
  { text: '超管', value: 'super_admin' },
  { text: '管理员', value: 'admin' },
  { text: '用户', value: 'user' },
]

const monthOptions = [
  { text: '1个月', value: 1 },
  { text: '3个月', value: 3 },
  { text: '6个月', value: 6 },
  { text: '12个月', value: 12 },
]

const totalPages = computed(() => Math.max(1, Math.ceil((total.value || 0) / (limit.value || 20))))
const enabledCount = computed(() => users.value.filter((item) => item.isActive).length)
const paidPlanCount = computed(() => users.value.filter((item) => item.plan && item.plan !== 'free').length)
const pageMonitorCount = computed(() => users.value.reduce((sum, item) => sum + Number(item.monitorCount || 0), 0))

function planText(value?: string) {
  return { free: '免费版', pro: '专业版', enterprise: '企业版', api: 'API版' }[String(value || '')] || value || '未设置'
}

function roleText(value?: string) {
  return { super_admin: '超管', admin: '管理员', user: '用户' }[String(value || '')] || value || '未知'
}

function planTagType(value?: string) {
  return { free: 'default', pro: 'warning', enterprise: 'danger', api: 'primary' }[String(value || '')] || 'default'
}

function formatTime(value?: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function creditBalance(user: any) {
  return Number(user?.creditSummary?.totalBalance || 0)
}

async function load() {
  loading.value = true
  try {
    await ensureAdmin()
    const res = await getUsers({ q: q.value || undefined, page: page.value, limit: limit.value })
    users.value = res.users || []
    total.value = Number(res.total || 0)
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

async function openUserDetail(user: any) {
  detailVisible.value = true
  detailUser.value = { ...user }
  detailMonitors.value = []
  detailAlerts.value = []
  detailCreditSummary.value = user?.creditSummary || {}
  editPlan.value = String(user.plan || 'free')
  editRole.value = String(user.role || 'user')
  editMonths.value = 1
  creditBucket.value = 'paid'
  creditPoints.value = ''
  creditNote.value = ''
  
  try {
    const res = await getUserDetail(user.id)
    detailUser.value = res.user || detailUser.value
    detailMonitors.value = res.monitors || []
    detailAlerts.value = res.alerts || []
    detailCreditSummary.value = res.creditAccount || res.user?.creditSummary || {}
    editPlan.value = String((res.user || user).plan || 'free')
    editRole.value = String((res.user || user).role || 'user')
  } catch (e: any) {
    showToast(e.message || '加载详情失败')
  }
}

async function savePlan() {
  if (!detailUser.value) return
  saving.value = true
  try {
    await updateUserPlan(detailUser.value.id, editPlan.value, editPlan.value === 'free' ? undefined : editMonths.value)
    showToast('套餐已更新')
    await load()
    detailVisible.value = false
  } catch (e: any) {
    showToast(e.message || '更新失败')
  } finally {
    saving.value = false
  }
}

async function saveRole() {
  if (!detailUser.value) return
  saving.value = true
  try {
    await updateUserRole(detailUser.value.id, editRole.value)
    showToast('角色已更新')
    await load()
    detailVisible.value = false
  } catch (e: any) {
    showToast(e.message || '更新失败')
  } finally {
    saving.value = false
  }
}

async function toggleActive() {
  if (!detailUser.value) return
  saving.value = true
  try {
    await setUserActive(detailUser.value.id, !detailUser.value.isActive)
    showToast('状态已更新')
    await load()
    detailVisible.value = false
  } catch (e: any) {
    showToast(e.message || '更新失败')
  } finally {
    saving.value = false
  }
}

async function handleGrantCredits() {
  if (!detailUser.value) return
  const points = Number(creditPoints.value)
  if (!Number.isFinite(points) || points <= 0) {
    showToast('积分数量必须大于 0')
    return
  }
  
  saving.value = true
  try {
    await grantUserCredits(detailUser.value.id, {
      points,
      bucket: creditBucket.value,
      note: creditNote.value.trim() || undefined,
    })
    showToast(creditBucket.value === 'bonus' ? '赠送积分已到账' : '充值积分已到账')
    creditPoints.value = ''
    creditNote.value = ''
    await load()
  } catch (e: any) {
    showToast(e.message || '发积分失败')
  } finally {
    saving.value = false
  }
}

async function handleResetPassword() {
  if (!detailUser.value) return
  const userName = detailUser.value.nickname || detailUser.value.username || '该用户'
  try {
    await showConfirmDialog({
      title: '重置密码确认',
      message: `确定要将用户「${userName}」的密码重置为 123456 吗？`,
      confirmButtonText: '确定重置',
      confirmButtonColor: '#ee0a24',
      cancelButtonText: '取消',
    })
  } catch {
    return // 用户点击取消
  }

  resettingPassword.value = true
  try {
    await changeUserPassword(detailUser.value.id, { newPassword: '123456' })
    showToast('密码已成功重置为 123456')
  } catch (e: any) {
    showToast(e.message || '重置密码失败')
  } finally {
    resettingPassword.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.page {
  padding: 12px;
  background: #f7f8fa;
  min-height: 100vh;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}

.stat-card {
  background: #fff;
  border-radius: 12px;
  padding: 12px 8px;
  text-align: center;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.stat-label {
  font-size: 11px;
  color: #888;
}

.stat-value {
  margin-top: 4px;
  font-size: 18px;
  font-weight: 700;
  color: #222;
}

.card {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
}

.title {
  font-size: 16px;
  font-weight: 700;
  color: #222;
}

.sub-text {
  font-size: 12px;
  color: #888;
  margin-top: 4px;
}

.user-list {
  margin-top: 12px;
}

.user-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 0;
  border-bottom: 1px solid #f2f3f5;
  cursor: pointer;
}

.user-row:last-child {
  border-bottom: none;
}

.user-main {
  flex: 1;
  min-width: 0;
}

.user-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.user-name {
  font-size: 15px;
  font-weight: 600;
  color: #222;
}

.tag-row {
  display: flex;
  gap: 6px;
}

.user-sub {
  font-size: 12px;
  color: #666;
  margin-bottom: 4px;
}

.user-meta {
  font-size: 12px;
  color: #888;
  display: flex;
  gap: 12px;
}

.user-arrow {
  color: #c8c9cc;
  font-size: 16px;
  margin-left: 12px;
}

.pager-row {
  margin-top: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.pager-text {
  font-size: 12px;
  color: #888;
}

/* Popup styles */
.popup-wrap {
  padding: 16px;
  overflow-y: auto;
  height: 100%;
}

.popup-title {
  font-size: 18px;
  font-weight: 700;
  color: #222;
}

.popup-sub {
  font-size: 13px;
  color: #888;
  margin-top: 4px;
  margin-bottom: 12px;
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}

.detail-card {
  background: #f7f8fa;
  border-radius: 8px;
  padding: 12px;
  text-align: center;
}

.detail-label {
  font-size: 12px;
  color: #888;
}

.detail-value {
  margin-top: 4px;
  font-size: 16px;
  font-weight: 700;
  color: #222;
}

.section-title {
  font-size: 14px;
  font-weight: 700;
  color: #222;
  margin: 16px 0 8px;
}

.form-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.plain-select,
.plain-input {
  width: 100%;
  border: 1px solid #ddd;
  border-radius: 8px;
  padding: 10px;
  background: #fff;
  font-size: 14px;
  box-sizing: border-box;
}
</style>