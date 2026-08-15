<template>
  <div class="page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title">数据报告</div>
      <van-field v-model="hotelId" placeholder="酒店ID" />
      <van-field v-model="date" placeholder="日期 YYYY-MM-DD (日报)" />
      <div style="display:flex; gap:8px;">
        <van-button type="primary" @click="loadDaily">日报</van-button>
        <van-button type="success" @click="loadWeekly">周报</van-button>
        <van-button type="warning" @click="loadMonthly">月报</van-button>
      </div>
    </div>

    <div class="card">
      <van-skeleton v-if="loading" title :row="3" />
      <div v-else-if="report">
        <div class="title">{{ report.type || '日报' }}</div>
        <div v-if="report.dateRange">{{ report.dateRange.start }} ~ {{ report.dateRange.end }}</div>
        <div v-if="report.price">
          <div>最低价：{{ report.price.min }}</div>
          <div>最高价：{{ report.price.max }}</div>
          <div>均价：{{ report.price.avg }}</div>
        </div>
      </div>
      <van-empty v-else description="暂无报告" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { showToast } from 'vant'
import { getDailyReport, getWeeklyReport, getMonthlyReport } from '../services/reports'

const hotelId = ref('')
const date = ref('')
const report = ref<any>(null)
const loading = ref(false)

const loadDaily = async () => {
  if (!hotelId.value) return showToast('请输入酒店ID')
  loading.value = true
  try {
    report.value = await getDailyReport(hotelId.value, date.value || undefined)
  } catch (e: any) { showToast(e.message || '加载失败') }
  finally { loading.value = false }
}

const loadWeekly = async () => {
  if (!hotelId.value) return showToast('请输入酒店ID')
  loading.value = true
  try {
    report.value = await getWeeklyReport(hotelId.value)
  } catch (e: any) { showToast(e.message || '加载失败') }
  finally { loading.value = false }
}

const loadMonthly = async () => {
  if (!hotelId.value) return showToast('请输入酒店ID')
  loading.value = true
  try {
    report.value = await getMonthlyReport(hotelId.value)
  } catch (e: any) { showToast(e.message || '加载失败') }
  finally { loading.value = false }
}
</script>
