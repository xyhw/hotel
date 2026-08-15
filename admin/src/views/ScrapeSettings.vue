<template>
  <div class="page-container">
    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>未来7天采集</span>
          <el-button type="primary" size="small" @click="handleSaveFuture7d" :loading="savingFuture7d">保存配置</el-button>
        </div>
      </template>

      <el-form label-width="180px" style="max-width: 920px" v-loading="loading">
        <el-form-item label="启用未来7天采集"><el-switch v-model="future7dConfig.enabled" /></el-form-item>
        <el-form-item label="采集时间">
          <el-time-select v-model="future7dConfig.time" :picker-options="{ start: '00:00', step: '01:00', end: '23:00' }" placeholder="选择时间" />
          <el-text type="info" size="small" style="margin-left: 12px">每天固定时间采集未来7天价格，默认 15:00</el-text>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>采集与调度参数</span>
          <el-button type="primary" size="small" @click="handleSaveSettings" :loading="savingSettings">保存参数</el-button>
        </div>
      </template>

      <el-form :model="settings" label-width="180px" style="max-width: 920px" v-loading="loading">
        <el-divider content-position="left">H5 通道</el-divider>
        <el-form-item label="H5 间隔最小(ms)"><el-input-number v-model="settings['scraper.h5.delayMinMs']" :min="0" :step="500" /></el-form-item>
        <el-form-item label="H5 间隔最大(ms)"><el-input-number v-model="settings['scraper.h5.delayMaxMs']" :min="0" :step="500" /></el-form-item>
        <el-form-item label="H5 冷却(ms)"><el-input-number v-model="settings['scraper.h5.cooldownMs']" :min="60000" :step="60000" /></el-form-item>

        <el-divider content-position="left">PC 通道</el-divider>
        <el-form-item label="PC 间隔最小(ms)"><el-input-number v-model="settings['scraper.pc.delayMinMs']" :min="0" :step="500" /></el-form-item>
        <el-form-item label="PC 间隔最大(ms)"><el-input-number v-model="settings['scraper.pc.delayMaxMs']" :min="0" :step="500" /></el-form-item>
        <el-form-item label="PC 冷却(ms)"><el-input-number v-model="settings['scraper.pc.cooldownMs']" :min="60000" :step="60000" /></el-form-item>

        <el-divider content-position="left">Browser 与调度</el-divider>
        <el-form-item label="Browser 间隔最小(ms)"><el-input-number v-model="settings['scraper.browser.delayMinMs']" :min="0" :step="500" /></el-form-item>
        <el-form-item label="Browser 间隔最大(ms)"><el-input-number v-model="settings['scraper.browser.delayMaxMs']" :min="0" :step="500" /></el-form-item>
        <el-form-item label="Browser 冷却(ms)"><el-input-number v-model="settings['scraper.browser.cooldownMs']" :min="60000" :step="60000" /></el-form-item>
        <el-form-item label="Scheduler batch 上限"><el-input-number v-model="settings['scraper.scheduler.batchLimit']" :min="1" :step="1" /></el-form-item>
        <el-form-item label="Scheduler 抖动最小(ms)"><el-input-number v-model="settings['scraper.scheduler.jitterMinMs']" :min="0" :step="1000" /></el-form-item>
        <el-form-item label="Scheduler 抖动最大(ms)"><el-input-number v-model="settings['scraper.scheduler.jitterMaxMs']" :min="0" :step="1000" /></el-form-item>
        <el-form-item label="最小重采间隔(ms)"><el-input-number v-model="settings['scraper.scheduler.minRevisitMs']" :min="300000" :step="60000" /></el-form-item>
      </el-form>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getConfig, getFuture7dConfig, saveConfig, saveFuture7dConfig } from '../api/admin'
import { defaultSettings } from '../settings/defaults'

const loading = ref(false)
const savingFuture7d = ref(false)
const savingSettings = ref(false)
const settings = ref({ ...defaultSettings })
const future7dConfig = ref({ enabled: true, time: '15:00' })

async function load() {
  loading.value = true
  try {
    const [configRes, futureRes] = await Promise.all([getConfig(), getFuture7dConfig()])
    if (configRes?.config) settings.value = { ...defaultSettings, ...configRes.config }
    if (futureRes) {
      const hour = String(futureRes.hour || 15).padStart(2, '0')
      const minute = String(futureRes.minute || 0).padStart(2, '0')
      future7dConfig.value = {
        enabled: futureRes.enabled !== false,
        time: `${hour}:${minute}`,
      }
    }
  } catch (error) {
    ElMessage.error('加载采集配置失败')
  } finally {
    loading.value = false
  }
}

async function handleSaveFuture7d() {
  savingFuture7d.value = true
  try {
    const [hour, minute] = (future7dConfig.value.time || '15:00').split(':').map(Number)
    await saveFuture7dConfig({
      enabled: future7dConfig.value.enabled,
      hour: hour || 15,
      minute: minute || 0,
    })
    ElMessage.success('未来7天采集配置已保存')
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    savingFuture7d.value = false
  }
}

async function handleSaveSettings() {
  savingSettings.value = true
  try {
    await saveConfig(settings.value)
    ElMessage.success('采集参数已保存')
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    savingSettings.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
</style>
