<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>套餐权益配置</span>
          <el-button type="primary" size="small" @click="handleSavePlans" :loading="saving">保存配置</el-button>
        </div>
      </template>

      <el-table :data="plans" border stripe size="small" table-layout="auto" v-loading="loading">
        <el-table-column label="套餐" min-width="140">
          <template #default="{ row }">
            <div><b>{{ row.name }}</b></div>
            <div class="sub-text">{{ row.description }}</div>
          </template>
        </el-table-column>
        <el-table-column label="启用" width="80" align="center">
          <template #default="{ row }">
            <el-switch v-model="row.enabled" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="积分/月" width="110" align="center">
          <template #default="{ row }">
            <el-input-number v-model="row.creditCostMonthly" :min="0" size="small" controls-position="right" />
          </template>
        </el-table-column>
        <el-table-column label="酒店上限" width="110" align="center">
          <template #default="{ row }">
            <el-input-number v-model="row.hotelLimit" :min="1" size="small" controls-position="right" />
          </template>
        </el-table-column>
        <el-table-column label="即时采集/日" width="120" align="center">
          <template #default="{ row }">
            <el-input-number v-model="row.instantScrapeDailyLimit" :min="0" size="small" controls-position="right" />
          </template>
        </el-table-column>
        <el-table-column label="AI建议/月" width="110" align="center">
          <template #default="{ row }">
            <el-input-number v-model="row.aiAdviceMonthlyLimit" :min="0" size="small" controls-position="right" />
          </template>
        </el-table-column>
        <el-table-column label="监控间隔(分)" width="120" align="center">
          <template #default="{ row }">
            <el-input-number v-model="row.monitorIntervalMin" :min="5" size="small" controls-position="right" />
          </template>
        </el-table-column>
        <el-table-column label="高级告警" width="90" align="center">
          <template #default="{ row }">
            <el-switch v-model="row.advancedAlertEnabled" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="多渠道" width="80" align="center">
          <template #default="{ row }">
            <el-switch v-model="row.multiChannelEnabled" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="竞争圈管理" width="100" align="center">
          <template #default="{ row }">
            <el-switch v-model="row.competitorManageEnabled" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="竞争圈上限" width="110" align="center">
          <template #default="{ row }">
            <el-input-number v-model="row.competitorLimit" :min="1" size="small" controls-position="right" />
          </template>
        </el-table-column>
        <el-table-column label="基础对比" width="90" align="center">
          <template #default="{ row }">
            <el-switch v-model="row.compareAnalyticsEnabled" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="高级对比" width="90" align="center">
          <template #default="{ row }">
            <el-switch v-model="row.premiumCompareEnabled" size="small" />
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getPlans, updatePlanDef } from '../api/admin'

const loading = ref(false)
const saving = ref(false)
const plans = ref([])

async function loadPlans() {
  loading.value = true
  try {
    const res = await getPlans()
    plans.value = res?.plans || []
  } catch (error) {
    ElMessage.error('加载套餐配置失败')
  } finally {
    loading.value = false
  }
}

async function handleSavePlans() {
  saving.value = true
  try {
    await Promise.all(plans.value.map((plan) => updatePlanDef(plan.code, plan)))
    ElMessage.success('套餐配置已保存')
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    saving.value = false
  }
}

onMounted(loadPlans)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
.sub-text { font-size:12px; color:#909399; margin-top:4px; }
</style>
