<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>预警管理 <el-badge :value="unreadCount" type="danger" style="margin-left:8px" /></span>
          <div class="header-actions">
            <el-select v-model="filterType" placeholder="类型" clearable style="width:150px" @change="loadAlerts">
              <el-option label="库存紧张" value="stock_low" />
              <el-option label="价格波动" value="price_change" />
              <el-option label="连续高售罄" value="sold_out" />
              <el-option label="周末涨价" value="weekend_surge" />
            </el-select>
            <el-button type="primary" size="small" @click="openCreateRule">新增规则</el-button>
            <el-button size="small" :loading="marking" @click="markAllRead">全部已读</el-button>
            <el-button size="small" :loading="loading || rulesLoading" @click="refreshAll">
              <el-icon><Refresh /></el-icon>
            </el-button>
          </div>
        </div>
      </template>

      <el-tabs v-model="activeTab">
        <el-tab-pane label="预警记录" name="alerts">
          <div class="toolbar-row">
            <el-select v-model="filterStatus" placeholder="状态" clearable style="width:140px" @change="loadAlerts">
              <el-option label="待处理" value="pending" />
              <el-option label="处理中" value="processing" />
              <el-option label="已备注" value="resolved" />
              <el-option label="已忽略" value="ignored" />
              <el-option label="已过期归档" value="expired" />
            </el-select>
            <el-select v-model="filterFavorite" placeholder="收藏" clearable style="width:120px" @change="loadAlerts">
              <el-option label="已收藏" :value="true" />
            </el-select>
          </div>

          <el-empty v-if="alerts.length === 0 && !loading" description="暂无预警记录" />
          <el-table v-else :data="alerts" v-loading="loading" size="small" border stripe table-layout="auto">
            <el-table-column label="类型" width="120">
              <template #default="{ row }">
                <el-tag :type="alertTypeMap[row.type]?.tag || 'info'">{{ alertTypeMap[row.type]?.label || row.type }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="标题" min-width="260" show-overflow-tooltip>
              <template #default="{ row }">
                <div style="font-weight:600;">{{ row.title || '-' }}</div>
                <div style="font-size:12px;color:#666;">{{ row.detail || '-' }}</div>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="100" align="center">
              <template #default="{ row }">
                <el-tag :type="statusTagMap[row.status] || 'info'">{{ statusText(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="收藏" width="80" align="center">
              <template #default="{ row }">
                <el-button size="small" link :type="row.isFavorite ? 'warning' : 'default'" @click="toggleFavorite(row)">
                  {{ row.isFavorite ? '已收藏' : '收藏' }}
                </el-button>
              </template>
            </el-table-column>
            <el-table-column label="已读" width="80" align="center">
              <template #default="{ row }">
                <el-icon v-if="row.isRead" color="#67c23a"><Check /></el-icon>
                <el-icon v-else color="#e6a23c"><Bell /></el-icon>
              </template>
            </el-table-column>
            <el-table-column label="时间" width="170">
              <template #default="{ row }">{{ formatTime(row.sentAt || row.createdAt) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="240" fixed="right">
              <template #default="{ row }">
                <el-button size="small" link @click="markRead(row)" v-if="!row.isRead">标记已读</el-button>
                <el-dropdown trigger="click" @command="(cmd) => changeAlertStatus(row, cmd)">
                  <el-button size="small" link>流转</el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item command="processing">已知晓</el-dropdown-item>
                      <el-dropdown-item command="resolved">标记已备注</el-dropdown-item>
                      <el-dropdown-item command="ignored">忽略</el-dropdown-item>
                      <el-dropdown-item command="pending">设为待处理</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <el-popconfirm title="确认删除？" @confirm="deleteAlert(row)">
                  <template #reference>
                    <el-button size="small" type="danger" link>删除</el-button>
                  </template>
                </el-popconfirm>
              </template>
            </el-table-column>
          </el-table>
          <div class="table-footer">
            <div class="table-summary">预警记录默认每页 10 条。</div>
            <el-pagination
              v-model:current-page="alertPage"
              v-model:page-size="alertPageSize"
              :page-sizes="[10, 20, 50]"
              :total="alertTotal"
              layout="total, sizes, prev, pager, next"
              @current-change="loadAlerts"
              @size-change="handleAlertSizeChange"
            />
          </div>
          <div class="footnote">未读数统计口径：最近30天</div>
        </el-tab-pane>

        <el-tab-pane label="预警规则" name="rules">
          <div class="toolbar-row">
            <el-select v-model="ruleFilterScope" placeholder="范围" clearable style="width:140px" @change="loadRules">
              <el-option label="全部酒店" value="global" />
              <el-option label="指定酒店" value="hotel" />
            </el-select>
            <el-select v-model="ruleFilterEnabled" placeholder="状态" clearable style="width:120px" @change="loadRules">
              <el-option label="启用" :value="true" />
              <el-option label="停用" :value="false" />
            </el-select>
          </div>

          <el-table :data="rules" v-loading="rulesLoading" size="small" border stripe table-layout="auto">
            <el-table-column label="规则名" min-width="220">
              <template #default="{ row }">
                <div style="font-weight:600;">{{ row.name || '-' }}</div>
                <div style="font-size:12px;color:#666;">{{ row.description || '-' }}</div>
              </template>
            </el-table-column>
            <el-table-column label="范围" width="100" align="center">
              <template #default="{ row }">
                <el-tag :type="row.scope === 'hotel' ? 'warning' : 'success'">{{ row.scope === 'hotel' ? '单酒店' : '全局' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="条件" min-width="260" show-overflow-tooltip>
              <template #default="{ row }">
                {{ metricLabel(row.metric) }} {{ operatorLabel(row.operator) }} {{ row.threshold }}
                <span v-if="row.thresholdMax !== null && row.thresholdMax !== undefined"> ~ {{ row.thresholdMax }}</span>
              </template>
            </el-table-column>
            <el-table-column label="等级" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="severityTag(row.severity)">{{ severityLabel(row.severity) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="系统" width="80" align="center">
              <template #default="{ row }">
                <el-tag :type="row.isSystem ? 'info' : 'success'">{{ row.isSystem ? '是' : '否' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="启用" width="80" align="center">
              <template #default="{ row }">
                <el-switch :model-value="row.enabled" @change="(v) => toggleRule(row, v)" />
              </template>
            </el-table-column>
            <el-table-column label="操作" width="140" fixed="right">
              <template #default="{ row }">
                <el-button size="small" link @click="openEditRule(row)">编辑</el-button>
                <el-popconfirm v-if="!row.isSystem" title="确认删除该规则？" @confirm="removeRule(row)">
                  <template #reference>
                    <el-button size="small" type="danger" link>删除</el-button>
                  </template>
                </el-popconfirm>
              </template>
            </el-table-column>
          </el-table>
          <div class="table-footer">
            <div class="table-summary">规则列表默认每页 10 条。</div>
            <el-pagination
              v-model:current-page="rulePage"
              v-model:page-size="rulePageSize"
              :page-sizes="[10, 20, 50]"
              :total="ruleTotal"
              layout="total, sizes, prev, pager, next"
              @current-change="loadRules"
              @size-change="handleRuleSizeChange"
            />
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <el-dialog v-model="ruleDialogVisible" :title="ruleFormMode === 'create' ? '新增预警规则' : '编辑预警规则'" width="620px" destroy-on-close>
      <el-form :model="ruleForm" label-width="100px">
        <el-form-item label="规则名称" required>
          <el-input v-model="ruleForm.name" placeholder="例如：核心门店价格波动提醒" />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="ruleForm.description" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item label="生效范围">
          <el-radio-group v-model="ruleForm.scope" :disabled="isSystemLocked">
            <el-radio label="global">全部酒店</el-radio>
            <el-radio label="hotel">指定酒店</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="酒店ID" v-if="ruleForm.scope === 'hotel'">
          <el-input v-model="ruleForm.hotelId" :disabled="isSystemLocked" />
        </el-form-item>
        <el-form-item label="指标" required>
          <el-select v-model="ruleForm.metric" style="width:100%" :disabled="isSystemLocked">
            <el-option v-for="m in metricOptions" :key="m.value" :label="m.label" :value="m.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="条件" required>
          <div class="rule-condition-row">
            <el-select v-model="ruleForm.operator" style="width:160px" :disabled="isSystemLocked">
              <el-option v-for="op in operatorOptions" :key="op.value" :label="op.label" :value="op.value" />
            </el-select>
            <el-input-number v-model="ruleForm.threshold" :min="0" style="width:180px" />
            <el-input-number v-model="ruleForm.thresholdMax" :min="0" style="width:180px" />
          </div>
        </el-form-item>
        <el-form-item label="预警等级">
          <el-select v-model="ruleForm.severity" style="width:160px">
            <el-option label="低" value="low" />
            <el-option label="中" value="medium" />
            <el-option label="高" value="high" />
          </el-select>
        </el-form-item>
        <el-form-item label="冷却分钟">
          <el-input-number v-model="ruleForm.cooldownMinutes" :min="1" :max="10080" />
        </el-form-item>
        <el-form-item label="通知方式">
          <el-select v-model="ruleForm.notifyMode" style="width:160px">
            <el-option label="即时" value="immediate" />
            <el-option label="摘要" value="digest" />
            <el-option label="静默" value="silent" />
          </el-select>
        </el-form-item>
        <el-form-item label="启用">
          <el-switch v-model="ruleForm.enabled" />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="ruleDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="ruleSaving" @click="saveRule">{{ ruleFormMode === 'create' ? '创建' : '保存' }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, reactive, ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import {
  getAlerts,
  markReadAlerts,
  updateAlertStatus,
  favoriteAlert,
  getAlertRules,
  createAlertRule,
  updateAlertRule,
  deleteAlertRule,
} from '../api/alerts'
import { deleteAlert as apiDeleteAlert } from '../api/admin'

const loading = ref(false)
const rulesLoading = ref(false)
const marking = ref(false)
const alerts = ref([])
const rules = ref([])
const unreadCount = ref(0)
const activeTab = ref('alerts')
const alertTotal = ref(0)
const alertPage = ref(1)
const alertPageSize = ref(10)
const ruleTotal = ref(0)
const rulePage = ref(1)
const rulePageSize = ref(10)

const filterType = ref('')
const filterStatus = ref('')
const filterFavorite = ref(undefined)

const ruleFilterScope = ref('')
const ruleFilterEnabled = ref(undefined)

const ruleDialogVisible = ref(false)
const ruleFormMode = ref('create')
const ruleEditingId = ref('')
const ruleSaving = ref(false)
const ruleFormSystem = ref(false)

const alertTypeMap = {
  stock_low: { label: '库存紧张', tag: 'danger' },
  price_change: { label: '价格波动', tag: 'warning' },
  sold_out: { label: '连续高售罄', tag: 'danger' },
  weekend_surge: { label: '周末涨价', tag: 'warning' },
  custom: { label: '自定义', tag: 'info' },
}

const metricOptions = [
  { value: 'min_price', label: '最低价' },
  { value: 'price_change_pct', label: '价格变化百分比' },
  { value: 'sold_out_rate', label: '售罄率' },
  { value: 'min_stock', label: '最小库存' },
  { value: 'low_stock_count', label: '低库存房型数' },
  { value: 'consecutive_soldout_3d', label: '连续3天高售罄' },
  { value: 'weekend_surge_pct', label: '周末涨幅' },
]

const operatorOptions = [
  { value: 'gt', label: '大于' },
  { value: 'gte', label: '大于等于' },
  { value: 'lt', label: '小于' },
  { value: 'lte', label: '小于等于' },
  { value: 'eq', label: '等于' },
  { value: 'between', label: '区间' },
]

const defaultRuleForm = () => ({
  name: '',
  description: '',
  enabled: true,
  scope: 'global',
  hotelId: '',
  metric: 'price_change_pct',
  operator: 'gte',
  threshold: 10,
  thresholdMax: null,
  severity: 'medium',
  cooldownMinutes: 60,
  notifyMode: 'immediate',
  actionSuggestion: '',
})

const ruleForm = reactive(defaultRuleForm())
const isSystemLocked = computed(() => ruleFormMode.value === 'edit' && ruleFormSystem.value)

function formatTime(v) {
  return new Date(v).toLocaleString('zh-CN')
}
function statusText(v) {
  return ({ pending: '待处理', processing: '处理中', resolved: '已备注', ignored: '已忽略', expired: '已过期归档' }[v] || v || '-')
}
function statusTagMap(v) {
  return ({ pending: 'warning', processing: 'primary', resolved: 'success', ignored: 'info', expired: 'info' }[v] || 'info')
}
function metricLabel(v) {
  return metricOptions.find(x => x.value === v)?.label || v || '-'
}
function operatorLabel(v) {
  return operatorOptions.find(x => x.value === v)?.label || v || '-'
}
function severityLabel(v) {
  return ({ low: '低', medium: '中', high: '高' }[v] || v || '-')
}
function severityTag(v) {
  return ({ low: 'info', medium: 'warning', high: 'danger' }[v] || 'info')
}

async function loadAlerts() {
  loading.value = true
  try {
    const params = {
      page: alertPage.value,
      limit: alertPageSize.value,
    }
    if (filterType.value) params.type = filterType.value
    if (filterStatus.value) params.status = filterStatus.value
    if (filterFavorite.value === true) params.favorite = true
    const res = await getAlerts(params)
    alerts.value = res.alerts || []
    unreadCount.value = Number(res.unreadCount || 0)
    alertTotal.value = Number(res.total || 0)
  } catch (e) {
    ElMessage.error('获取预警失败')
  } finally {
    loading.value = false
  }
}

async function loadRules() {
  rulesLoading.value = true
  try {
    const params = {
      page: rulePage.value,
      limit: rulePageSize.value,
    }
    if (ruleFilterScope.value) params.scope = ruleFilterScope.value
    if (ruleFilterEnabled.value === true || ruleFilterEnabled.value === false) params.enabled = ruleFilterEnabled.value
    const res = await getAlertRules(params)
    rules.value = Array.isArray(res) ? res : (res.rules || [])
    ruleTotal.value = Number(res.total || rules.value.length || 0)
  } catch (e) {
    ElMessage.error('获取规则失败')
  } finally {
    rulesLoading.value = false
  }
}

function resetRuleForm() {
  Object.assign(ruleForm, defaultRuleForm())
  ruleEditingId.value = ''
  ruleFormSystem.value = false
}

function openCreateRule() {
  resetRuleForm()
  ruleFormMode.value = 'create'
  ruleDialogVisible.value = true
}

function openEditRule(row) {
  resetRuleForm()
  ruleFormMode.value = 'edit'
  ruleEditingId.value = row._id
  ruleFormSystem.value = !!row.isSystem
  Object.assign(ruleForm, {
    name: row.name || '',
    description: row.description || '',
    enabled: row.enabled !== false,
    scope: row.scope === 'hotel' ? 'hotel' : 'global',
    hotelId: row.hotelId || '',
    metric: row.metric || 'price_change_pct',
    operator: row.operator || 'gte',
    threshold: Number(row.threshold ?? 0),
    thresholdMax: row.thresholdMax === null || row.thresholdMax === undefined ? null : Number(row.thresholdMax),
    severity: row.severity || 'medium',
    cooldownMinutes: Number(row.cooldownMinutes || 60),
    notifyMode: row.notifyMode || 'immediate',
    actionSuggestion: row.actionSuggestion || '',
  })
  ruleDialogVisible.value = true
}

function buildRulePayload() {
  return {
    name: String(ruleForm.name || '').trim(),
    description: String(ruleForm.description || '').trim(),
    enabled: ruleForm.enabled !== false,
    scope: ruleForm.scope === 'hotel' ? 'hotel' : 'global',
    hotelId: ruleForm.scope === 'hotel' ? String(ruleForm.hotelId || '').trim() : '',
    metric: ruleForm.metric,
    operator: ruleForm.operator,
    threshold: Number(ruleForm.threshold ?? 0),
    thresholdMax: ruleForm.thresholdMax === null || ruleForm.thresholdMax === undefined || ruleForm.thresholdMax === '' ? null : Number(ruleForm.thresholdMax),
    severity: ruleForm.severity,
    cooldownMinutes: Math.max(1, Number(ruleForm.cooldownMinutes || 60)),
    notifyMode: ruleForm.notifyMode,
    actionSuggestion: String(ruleForm.actionSuggestion || '').trim(),
  }
}

async function saveRule() {
  const payload = buildRulePayload()
  if (!payload.name) return ElMessage.warning('请填写规则名称')
  if (!payload.metric) return ElMessage.warning('请选择指标')
  if (payload.scope === 'hotel' && !payload.hotelId) return ElMessage.warning('指定酒店规则必须填写酒店ID')

  ruleSaving.value = true
  try {
    if (ruleFormMode.value === 'create') {
      await createAlertRule(payload)
      ElMessage.success('规则已创建')
    } else {
      await updateAlertRule(ruleEditingId.value, payload)
      ElMessage.success('规则已更新')
    }
    ruleDialogVisible.value = false
    await loadRules()
  } catch (e) {
    ElMessage.error(e?.error || '保存失败')
  } finally {
    ruleSaving.value = false
  }
}

async function toggleRule(row, enabled) {
  try {
    await updateAlertRule(row._id, { enabled })
    row.enabled = !!enabled
    ElMessage.success(enabled ? '规则已启用' : '规则已停用')
  } catch (e) {
    ElMessage.error(e?.error || '操作失败')
  }
}

async function removeRule(row) {
  try {
    await deleteAlertRule(row._id)
    rules.value = rules.value.filter(r => r._id !== row._id)
    ElMessage.success('规则已删除')
  } catch (e) {
    ElMessage.error(e?.error || '删除失败')
  }
}

async function markRead(row) {
  try {
    await markReadAlerts([row._id])
    row.isRead = true
    unreadCount.value = Math.max(0, unreadCount.value - 1)
  } catch (e) {
    ElMessage.error('操作失败')
  }
}

async function markAllRead() {
  marking.value = true
  try {
    await markReadAlerts()
    alerts.value.forEach(a => { a.isRead = true })
    unreadCount.value = 0
    ElMessage.success('全部已标记为已读')
  } catch (e) {
    ElMessage.error('操作失败')
  } finally {
    marking.value = false
  }
}

async function toggleFavorite(row) {
  try {
    await favoriteAlert(row._id, !row.isFavorite)
    row.isFavorite = !row.isFavorite
    ElMessage.success(row.isFavorite ? '已收藏' : '已取消收藏')
  } catch (e) {
    ElMessage.error('操作失败')
  }
}

async function changeAlertStatus(row, status) {
  try {
    await updateAlertStatus(row._id, status)
    row.status = status
    if (status === 'resolved' || status === 'ignored') row.isRead = true
    ElMessage.success('状态已更新')
    await loadAlerts()
  } catch (e) {
    ElMessage.error(e?.error || '状态更新失败')
  }
}

async function deleteAlert(row) {
  try {
    await apiDeleteAlert(row._id)
    alerts.value = alerts.value.filter(a => a._id !== row._id)
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error('删除失败')
  }
}

async function refreshAll() {
  await Promise.all([loadAlerts(), loadRules()])
}

function handleAlertSizeChange() {
  alertPage.value = 1
  loadAlerts()
}

function handleRuleSizeChange() {
  rulePage.value = 1
  loadRules()
}

onMounted(refreshAll)
</script>

<style scoped>
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-weight: 600;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.toolbar-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.footnote { margin-top: 8px; font-size: 12px; color: #999; }
.rule-condition-row { display:flex; gap:8px; width:100%; }
.table-footer { margin-top: 14px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.table-summary { font-size:12px; color:#909399; }
</style>
