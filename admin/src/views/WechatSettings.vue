<template>
  <div class="page-container">
    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>公众号配置</span>
          <div class="header-actions">
            <el-button size="small" @click="loadAll" :loading="loading">
              <el-icon><Refresh /></el-icon>刷新
            </el-button>
            <el-button size="small" type="success" @click="handleTest" :loading="testing">测试连接</el-button>
            <el-button type="primary" size="small" @click="handleSave" :loading="saving">保存配置</el-button>
          </div>
        </div>
      </template>

      <el-alert
        v-if="envOverrideText"
        title="检测到部分环境变量覆盖"
        type="warning"
        :closable="false"
        show-icon
        style="margin-bottom: 16px;"
      >
        <template #default>
          当前这些字段会优先使用环境变量：{{ envOverrideText }}。如果想完全改成后台配置，先清掉容器里的对应 env。
        </template>
      </el-alert>

      <el-row :gutter="16" style="margin-bottom: 16px;">
        <el-col :span="8">
          <el-card shadow="hover">
            <el-statistic title="基础配置" :value="statusSummary.basic" suffix="/ 3" />
          </el-card>
        </el-col>
        <el-col :span="8">
          <el-card shadow="hover">
            <el-statistic title="模板配置" :value="statusSummary.templates" suffix="/ 3" />
          </el-card>
        </el-col>
        <el-col :span="8">
          <el-card shadow="hover">
            <div class="status-box">
              <span>连接状态</span>
              <el-tag :type="status?.configured ? 'success' : 'info'">
                {{ status?.configured ? '已配置' : '未完成' }}
              </el-tag>
            </div>
            <div class="status-sub">{{ maskedAppId || '未设置 AppID' }}</div>
          </el-card>
        </el-col>
      </el-row>

      <div v-loading="loading">
        <el-card v-for="group in groups" :key="group.key" shadow="never" style="margin-bottom: 16px;">
          <template #header>
            <div class="group-title">{{ group.label }}</div>
          </template>

          <el-form label-width="180px" style="max-width: 960px;">
            <el-form-item v-for="item in group.items" :key="item.key" :label="item.description || item.key">
              <el-input
                v-model="form[item.key]"
                :type="inputType(item.key, item.isSensitive)"
                :show-password="item.isSensitive && !isMaskedValue(item.key)"
                :placeholder="placeholderFor(item)"
              >
                <template v-if="item.isSensitive" #append>
                  <el-button @click="toggleSensitive(item.key)">
                    {{ hiddenKeys[item.key] === false ? '隐藏' : '显示' }}
                  </el-button>
                </template>
              </el-input>
              <div class="field-help">
                <span class="field-key">{{ item.key }}</span>
              </div>
            </el-form-item>
          </el-form>
        </el-card>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  bulkSaveWechatConfig,
  getWechatConfig,
  getWechatConfigStatus,
  testWechatConfig,
} from '../api/admin'

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const groups = ref([])
const status = ref(null)
const envOverride = ref({})
const form = ref({})
const hiddenKeys = ref({})
const originalMaskedKeys = ref({})

const maskedAppId = computed(() => status.value?.appId || '')
const envOverrideText = computed(() => {
  return Object.entries(envOverride.value || {})
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .join('、')
})

const statusSummary = computed(() => ({
  basic: Number(!!status.value?.hasAppId) + Number(!!status.value?.hasSecret) + Number(!!status.value?.hasToken),
  templates:
    Number(!!status.value?.hasPriceTemplate) +
    Number(!!status.value?.hasStockTemplate) +
    Number(!!status.value?.hasReportTemplate),
}))

function isMaskedString(value) {
  return typeof value === 'string' && value.includes('****')
}

function isMaskedValue(key) {
  return isMaskedString(form.value[key]) && originalMaskedKeys.value[key] === true
}

function inputType(key, isSensitive) {
  if (!isSensitive) return 'text'
  return hiddenKeys.value[key] === false ? 'text' : 'password'
}

function placeholderFor(item) {
  if (item.isSensitive && isMaskedValue(item.key)) {
    return '保持不变可直接保存'
  }
  return item.description || item.key
}

function toggleSensitive(key) {
  hiddenKeys.value[key] = hiddenKeys.value[key] === false ? true : false
}

async function loadAll() {
  loading.value = true
  try {
    const [configRes, statusRes] = await Promise.all([
      getWechatConfig(),
      getWechatConfigStatus(),
    ])
    groups.value = configRes?.groups || []
    envOverride.value = configRes?.envOverride || {}
    status.value = statusRes?.status || null
    if (statusRes?.appId) {
      status.value = { ...(status.value || {}), appId: statusRes.appId }
    }

    const nextForm = {}
    const nextMasked = {}
    const nextHidden = {}
    for (const group of groups.value) {
      for (const item of group.items || []) {
        nextForm[item.key] = item.value || ''
        nextMasked[item.key] = item.isSensitive && isMaskedString(item.value)
        if (item.isSensitive) nextHidden[item.key] = true
      }
    }
    form.value = nextForm
    originalMaskedKeys.value = nextMasked
    hiddenKeys.value = nextHidden
  } catch (error) {
    ElMessage.error(error?.message || '加载公众号配置失败')
  } finally {
    loading.value = false
  }
}

async function handleSave() {
  saving.value = true
  try {
    const configs = []
    for (const group of groups.value) {
      for (const item of group.items || []) {
        const value = form.value[item.key] ?? ''
        if (item.isSensitive && isMaskedString(value) && originalMaskedKeys.value[item.key]) {
          continue
        }
        configs.push({ key: item.key, value })
      }
    }
    await bulkSaveWechatConfig({ configs })
    ElMessage.success('公众号配置已保存')
    await loadAll()
  } catch (error) {
    ElMessage.error(error?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleTest() {
  testing.value = true
  try {
    const res = await testWechatConfig()
    ElMessage.success(res?.message || '连接成功')
    await loadAll()
  } catch (error) {
    ElMessage.error(error?.message || '测试失败')
  } finally {
    testing.value = false
  }
}

onMounted(loadAll)
</script>

<style scoped>
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
}

.header-actions {
  display: flex;
  gap: 8px;
}

.group-title {
  font-weight: 600;
}

.field-help {
  font-size: 12px;
  color: #909399;
  line-height: 1.4;
  margin-top: 4px;
}

.field-key {
  font-family: Menlo, Monaco, Consolas, monospace;
}

.status-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.status-sub {
  margin-top: 10px;
  color: #606266;
  font-size: 12px;
}
</style>
