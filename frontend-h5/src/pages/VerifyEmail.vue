<template>
  <div class="page">
    <div class="card">
      <div class="title">邮箱验证</div>
      <div class="helper-text">用于确认当前账号邮箱归属。</div>
      <van-field :model-value="token" label="验证令牌" readonly />
      <van-button block type="primary" :loading="loading" @click="onVerify">确认验证邮箱</van-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { verifyEmail } from '../services/profile'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const token = computed(() => String(route.query.token || ''))

async function onVerify() {
  if (!token.value) return showToast('缺少验证令牌')
  loading.value = true
  try {
    await verifyEmail(token.value)
    showToast('邮箱验证成功')
    router.replace('/profile')
  } catch (e: any) {
    showToast(e.message || '邮箱验证失败')
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.page { padding-bottom: 20px; }
.helper-text { margin-bottom: 12px; font-size: 12px; color: #888; }
</style>
