<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>积分充值管理</span>
          <div class="toolbar-row">
            <el-select v-model="filterStatus" placeholder="申请状态" clearable style="width: 140px" @change="handleFilterChange">
              <el-option label="待处理" value="pending" />
              <el-option label="已通过" value="approved" />
              <el-option label="已拒绝" value="rejected" />
              <el-option label="已取消" value="cancelled" />
            </el-select>
            <el-input v-model="searchQ" placeholder="搜索申请单号/用户/备注" clearable style="width: 260px" @keyup.enter="handleFilterChange" />
            <el-button type="primary" :loading="loading" @click="handleFilterChange">查询</el-button>
            <el-button :loading="loading" @click="loadRequests"><el-icon><Refresh /></el-icon></el-button>
          </div>
        </div>
      </template>

      <el-row :gutter="16" style="margin-bottom: 20px">
        <el-col :span="6"><el-statistic title="申请总数" :value="summary.total" /></el-col>
        <el-col :span="6"><el-statistic title="待处理" :value="summary.pending" /></el-col>
        <el-col :span="6"><el-statistic title="本月通过笔数" :value="summary.monthApprovedCount" /></el-col>
        <el-col :span="6"><el-statistic title="本月到账积分" :value="summary.monthApprovedPoints" /></el-col>
      </el-row>

      <div class="manual-recharge">
        <div class="section-title">手动充值 / 赠送</div>
        <el-form :inline="true" :model="manualForm" class="manual-form">
          <el-form-item label="目标用户">
            <el-select
              v-model="manualForm.userId"
              filterable
              remote
              reserve-keyword
              clearable
              placeholder="搜索昵称 / 用户名 / 邮箱"
              :remote-method="loadUserOptions"
              :loading="userSearchLoading"
              style="width: 320px"
            >
              <el-option
                v-for="item in userOptions"
                :key="item.id"
                :label="item.label"
                :value="item.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="类型">
            <el-select v-model="manualForm.bucket" style="width: 120px">
              <el-option label="充值积分" value="paid" />
              <el-option label="赠送积分" value="bonus" />
            </el-select>
          </el-form-item>
          <el-form-item label="积分">
            <el-input-number v-model="manualForm.points" :min="1" :step="10" />
          </el-form-item>
          <el-form-item label="备注">
            <el-input v-model="manualForm.note" placeholder="例如：线下到账 / 补偿积分" style="width: 260px" />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" :loading="manualSaving" @click="submitManualRecharge">确认发放</el-button>
          </el-form-item>
        </el-form>
      </div>

      <el-table :data="requests" v-loading="loading" size="small" border stripe table-layout="auto">
        <el-table-column prop="requestNo" label="申请单号" min-width="200" show-overflow-tooltip />
        <el-table-column label="用户" min-width="180">
          <template #default="{ row }">
            <div>{{ row.nickname || row.username || '-' }}</div>
            <div class="sub-text">{{ row.email || row.userId || '-' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="积分" width="110" align="center">
          <template #default="{ row }">{{ row.points || 0 }}</template>
        </el-table-column>
        <el-table-column label="方式" width="110" align="center">
          <template #default="{ row }">{{ channelLabel(row.channel) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100" align="center">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="note" label="用户备注" min-width="180" show-overflow-tooltip />
        <el-table-column prop="adminNote" label="处理备注" min-width="180" show-overflow-tooltip />
        <el-table-column label="申请时间" width="170">
          <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="处理时间" width="170">
          <template #default="{ row }">{{ fmt(row.processedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <template v-if="row.status === 'pending'">
              <el-button size="small" type="success" link @click="openReview(row, 'approve')">通过</el-button>
              <el-divider direction="vertical" />
              <el-button size="small" type="danger" link @click="openReview(row, 'reject')">拒绝</el-button>
            </template>
            <el-tag v-else size="small" type="info">已处理</el-tag>
          </template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <div class="table-summary">审批通过后会自动给用户发放充值积分，不接真实支付通道。</div>
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50]"
          :total="total"
          layout="total, sizes, prev, pager, next"
          @current-change="loadRequests"
          @size-change="handlePageSizeChange"
        />
      </div>
    </el-card>

    <el-dialog v-model="reviewVisible" :title="reviewAction === 'approve' ? '通过充值申请' : '拒绝充值申请'" width="460px">
      <el-form :model="reviewForm" label-width="110px">
        <el-form-item label="申请单号">
          <el-text>{{ currentRequest?.requestNo || '-' }}</el-text>
        </el-form-item>
        <el-form-item label="申请用户">
          <el-text>{{ currentRequest?.nickname || currentRequest?.username || '-' }}</el-text>
        </el-form-item>
        <el-form-item label="充值积分">
          <el-text>{{ currentRequest?.points || 0 }}</el-text>
        </el-form-item>
        <el-form-item label="处理备注">
          <el-input
            v-model="reviewForm.adminNote"
            type="textarea"
            :rows="3"
            maxlength="120"
            show-word-limit
            :placeholder="reviewAction === 'approve' ? '可填写线下到账说明' : '请填写拒绝原因'"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="reviewVisible = false">取消</el-button>
        <el-button :type="reviewAction === 'approve' ? 'success' : 'danger'" :loading="reviewSaving" @click="submitReview">
          {{ reviewAction === 'approve' ? '确认通过并充值' : '确认拒绝' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getCreditRecharges, getUsers, grantUserCredits, reviewCreditRecharge } from '../api/admin'

const loading = ref(false)
const reviewSaving = ref(false)
const userSearchLoading = ref(false)
const manualSaving = ref(false)
const requests = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const filterStatus = ref('')
const searchQ = ref('')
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
const reviewAction = ref('approve')
const currentRequest = ref(null)
const reviewForm = ref({ adminNote: '' })
const userOptions = ref([])
const manualForm = ref({
  userId: '',
  bucket: 'paid',
  points: 100,
  note: '',
})

const fmt = (v) => (v ? new Date(v).toLocaleString('zh-CN') : '-')
const channelLabel = (v) => ({ manual: '人工确认', wechat: '微信预留', alipay: '支付宝预留' }[v] || v || '-')
const statusLabel = (v) => ({ pending: '待处理', approved: '已通过', rejected: '已拒绝', cancelled: '已取消' }[v] || v || '-')
const statusType = (v) => ({ pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'info' }[v] || '')

async function loadUserOptions(query = '') {
  const keyword = String(query || '').trim()
  if (!keyword) {
    userOptions.value = []
    return
  }

  userSearchLoading.value = true
  try {
    const res = await getUsers({ q: keyword, page: 1, limit: 10 })
    userOptions.value = (res.users || []).map((item) => ({
      id: item.id,
      label: `${item.nickname || item.username || '-'} / ${item.email || item.username || item.id}`,
    }))
  } catch {
    userOptions.value = []
  } finally {
    userSearchLoading.value = false
  }
}

async function loadRequests() {
  loading.value = true
  try {
    const res = await getCreditRecharges({
      page: page.value,
      limit: pageSize.value,
      status: filterStatus.value || undefined,
      q: searchQ.value || undefined,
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
  } catch (e) {
    ElMessage.error(e?.error || '获取充值申请失败')
  } finally {
    loading.value = false
  }
}

function handleFilterChange() {
  page.value = 1
  loadRequests()
}

function handlePageSizeChange() {
  page.value = 1
  loadRequests()
}

async function openReview(row, action) {
  if (action === 'reject' && !row.note) {
    await ElMessageBox.alert('该申请没有填写用户备注，建议先确认线下情况再拒绝。', '提示', { type: 'warning' })
  }
  currentRequest.value = row
  reviewAction.value = action
  reviewForm.value = { adminNote: '' }
  reviewVisible.value = true
}

async function submitReview() {
  if (!currentRequest.value?.id) return
  if (reviewAction.value === 'reject' && !String(reviewForm.value.adminNote || '').trim()) {
    return ElMessage.warning('拒绝时请填写原因')
  }

  reviewSaving.value = true
  try {
    const res = await reviewCreditRecharge(currentRequest.value.id, {
      action: reviewAction.value,
      adminNote: reviewForm.value.adminNote,
    })
    ElMessage.success(res?.message || '处理成功')
    reviewVisible.value = false
    await loadRequests()
  } catch (e) {
    ElMessage.error(e?.error || '处理失败')
  } finally {
    reviewSaving.value = false
  }
}

async function submitManualRecharge() {
  if (!manualForm.value.userId) return ElMessage.warning('请先选择用户')
  if (!Number.isFinite(Number(manualForm.value.points)) || Number(manualForm.value.points) <= 0) {
    return ElMessage.warning('积分数量必须大于 0')
  }

  manualSaving.value = true
  try {
    const res = await grantUserCredits(manualForm.value.userId, {
      points: Number(manualForm.value.points),
      bucket: manualForm.value.bucket,
      note: manualForm.value.note,
    })
    ElMessage.success(res?.message || '积分已发放')
    manualForm.value = {
      userId: '',
      bucket: 'paid',
      points: 100,
      note: '',
    }
    userOptions.value = []
    await loadRequests()
  } catch (e) {
    ElMessage.error(e?.error || '发放失败')
  } finally {
    manualSaving.value = false
  }
}

onMounted(loadRequests)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; gap:12px; font-weight:600; }
.toolbar-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.manual-recharge { margin-bottom: 20px; padding: 16px; border: 1px solid #ebeef5; border-radius: 10px; background: #fafcff; }
.section-title { font-size: 14px; font-weight: 600; color: #303133; margin-bottom: 12px; }
.manual-form { display:flex; flex-wrap:wrap; }
.sub-text { font-size:12px; color:#909399; margin-top:4px; }
.table-footer { margin-top:16px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.table-summary { font-size:12px; color:#909399; }
</style>
