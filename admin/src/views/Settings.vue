<template>
  <div class="page-container">
    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>系统设置</span>
          <el-button type="primary" size="small" @click="handleSave" :loading="saving">保存配置</el-button>
        </div>
      </template>

      <el-form :model="settings" label-width="160px" style="max-width: 920px" v-loading="loading">
        <el-divider content-position="left">基础配置</el-divider>
        <el-form-item label="采集间隔（分钟）"><el-input-number v-model="settings.scrapeInterval" :min="10" :max="1440" :step="10" /></el-form-item>
        <el-form-item label="后端 API 地址"><el-input v-model="settings.apiBaseUrl" placeholder="http://localhost:3000/api" /></el-form-item>
        <el-form-item label="JWT 有效期（天）"><el-input-number v-model="settings.jwtExpireDays" :min="1" :max="30" /></el-form-item>

        <el-divider content-position="left">界面主题</el-divider>
        <el-form-item label="前端主题预设">
          <el-select v-model="settings.uiThemePreset" style="width: 280px">
            <el-option label="Classic · 旧版稳定" value="classic" />
            <el-option label="Editorial · 新版情报台" value="editorial" />
          </el-select>
        </el-form-item>
        <el-form-item label="说明">
          <div class="theme-help">
            Classic 保持现有界面结构与风险最小化；Editorial 会把 H5 前台切到新的运营情报视觉风格。
          </div>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>系统信息</span>
          <el-button size="small" @click="checkApiStatus" :loading="checking">检查连接</el-button>
        </div>
      </template>
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item label="后端版本">v0.1.0</el-descriptions-item>
        <el-descriptions-item label="后端状态"><el-tag :type="apiStatus ? 'success' : 'danger'">{{ apiStatus ? '正常' : '异常' }}</el-tag></el-descriptions-item>
        <el-descriptions-item label="MongoDB">Docker / 运行环境内</el-descriptions-item>
        <el-descriptions-item label="Redis">按部署模式决定</el-descriptions-item>
        <el-descriptions-item label="Node.js">v22.x</el-descriptions-item>
        <el-descriptions-item label="环境">{{ envMode }}</el-descriptions-item>
        <el-descriptions-item label="检查时间">{{ checkTime }}</el-descriptions-item>
      </el-descriptions>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import request from '../api/request'
import { getConfig, saveConfig } from '../api/admin'
import { defaultSettings } from '../settings/defaults'

const loading = ref(false)
const saving = ref(false)
const checking = ref(false)
const apiStatus = ref(true)
const checkTime = ref('-')
const envMode = ref('-')
const settings = ref({ ...defaultSettings })

async function loadSettings() {
  loading.value = true
  try {
    const res = await getConfig()
    if (res?.config) settings.value = { ...defaultSettings, ...res.config, uiThemePreset: res.config['ui.themePreset'] || res.config.uiThemePreset || 'classic' }
  } catch (error) {
    ElMessage.error('加载系统配置失败')
  } finally {
    loading.value = false
  }
}

async function handleSave() {
  saving.value = true
  try {
    await saveConfig({
      scrapeInterval: settings.value.scrapeInterval,
      apiBaseUrl: settings.value.apiBaseUrl,
      jwtExpireDays: settings.value.jwtExpireDays,
      'ui.themePreset': settings.value.uiThemePreset || 'classic',
    })
    ElMessage.success('系统配置已保存')
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    saving.value = false
  }
}

async function checkApiStatus() {
  checking.value = true
  try {
    const health = await request.get('/health').catch(() => null)
    apiStatus.value = !!health
    envMode.value = health?.env || 'unknown'
    ElMessage.success('API 连接正常')
  } catch {
    apiStatus.value = false
    ElMessage.error('API 连接异常')
  } finally {
    checking.value = false
    checkTime.value = new Date().toLocaleString('zh-CN')
  }
}

onMounted(async () => {
  await loadSettings()
  await checkApiStatus()
})
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
.theme-help { color:#666; line-height:1.7; max-width: 560px; }
</style>
