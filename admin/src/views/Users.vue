<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>用户管理 <el-tag size="small" type="info">共 {{ total }} 名用户</el-tag></span>
          <div style="display:flex;gap:12px;align-items:center">
            <el-select v-model="filterPlan" placeholder="套餐筛选" clearable style="width:120px" @change="loadUsers">
              <el-option label="免费版" value="free" />
              <el-option label="专业版" value="pro" />
              <el-option label="企业版" value="enterprise" />
            </el-select>
            <el-input v-model="searchQ" placeholder="搜索昵称/酒店/openid" clearable style="width:220px" @keyup.enter="loadUsers" />
            <el-button type="primary" @click="loadUsers" :loading="loading"><el-icon><Search /></el-icon> 搜索</el-button>
            <el-button @click="loadUsers" :loading="loading"><el-icon><Refresh /></el-icon></el-button>
          </div>
        </div>
      </template>

      <el-table :data="users" v-loading="loading" size="small" border>
        <el-table-column prop="nickname" label="昵称" width="120">
          <template #default="{ row }">{{ row.nickname || '未设置' }}</template>
        </el-table-column>
        <el-table-column prop="hotel" label="所属酒店" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">{{ row.hotel || '-' }}</template>
        </el-table-column>
        <el-table-column label="套餐" width="100">
          <template #default="{ row }">
            <el-tag :type="planType(row.plan)">{{ planLabel(row.plan) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.planActive ? 'success' : 'danger'" size="small">
              {{ row.planActive ? '有效' : '已过期' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="监控数" width="80" align="center">
          <template #default="{ row }">{{ row.monitorCount }} / {{ row.hotelLimit }}</template>
        </el-table-column>
        <el-table-column label="套餐到期" width="180">
          <template #default="{ row }">
            {{ row.planExpiry ? new Date(row.planExpiry).toLocaleString('zh-CN') : row.plan === 'free' ? '永久' : '-' }}
          </template>
        </el-table-column>
        <el-table-column label="注册时间" width="180">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</template>
        </el-table-column>
        <el-table-column label="操作" width="100" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" link @click="openEditPlan(row)">修改套餐</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div style="margin-top:16px;display:flex;justify-content:flex-end">
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next"
          @current-change="loadUsers"
        />
      </div>
    </el-card>

    <!-- 修改套餐弹窗 -->
    <el-dialog v-model="editDialog" title="修改用户套餐" width="400px">
      <el-form :model="editForm" label-width="100px">
        <el-form-item label="用户">
          <el-text>{{ editUser?.nickname || editUser?.id }}</el-text>
        </el-form-item>
        <el-form-item label="套餐">
          <el-select v-model="editForm.plan" style="width:100%">
            <el-option label="免费版" value="free" />
            <el-option label="专业版" value="pro" />
            <el-option label="企业版" value="enterprise" />
          </el-select>
        </el-form-item>
        <el-form-item label="有效期" v-if="editForm.plan !== 'free'">
          <el-select v-model="editForm.months" style="width:100%">
            <el-option label="1个月" :value="1" />
            <el-option label="3个月" :value="3" />
            <el-option label="6个月" :value="6" />
            <el-option label="12个月" :value="12" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editDialog = false">取消</el-button>
        <el-button type="primary" @click="handleUpdatePlan" :loading="saving">确认修改</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { getUsers, updateUserPlan } from '../api/admin'

const loading = ref(false)
const saving = ref(false)
const users = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const filterPlan = ref('')
const searchQ = ref('')
const editDialog = ref(false)
const editUser = ref(null)
const editForm = ref({ plan: 'free', months: 1 })

function planLabel(plan) {
  return { free: '免费版', pro: '专业版', enterprise: '企业版' }[plan] || plan
}
function planType(plan) {
  return { free: 'info', pro: 'warning', enterprise: 'danger' }[plan] || ''
}

async function loadUsers() {
  loading.value = true
  try {
    const res = await getUsers({ page: page.value, limit: pageSize.value, plan: filterPlan.value, q: searchQ.value })
    users.value = res.users || []
    total.value = res.total || 0
  } catch (e) {
    ElMessage.error('获取用户列表失败')
  } finally {
    loading.value = false
  }
}

function openEditPlan(user) {
  editUser.value = user
  editForm.value = { plan: user.plan, months: 1 }
  editDialog.value = true
}

async function handleUpdatePlan() {
  saving.value = true
  try {
    await updateUserPlan(editUser.value.id, editForm.value)
    ElMessage.success('套餐已更新')
    editDialog.value = false
    await loadUsers()
  } catch (e) {
    ElMessage.error(e?.error || '更新失败')
  } finally {
    saving.value = false
  }
}

onMounted(loadUsers)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
</style>
