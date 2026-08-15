<template>
  <div class="page">
    <div class="card">
      <div class="title">重置密码</div>
      <van-field :model-value="token" label="重置令牌" readonly />
      <van-field v-model="newPassword" label="新密码" type="password" placeholder="请输入新密码（至少6位）" />
      <van-field v-model="confirmPassword" label="确认密码" type="password" placeholder="请再次输入新密码" />
      <van-button block type="primary" :loading="loading" @click="onSubmit">确认重置</van-button>
      <div class="helper-text">如果你是从邮件链接打开，这里会自动带上 token。</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { resetPassword } from '../services/auth'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const newPassword = ref('')
const confirmPassword = ref('')
const token = computed(() => String(route.query.token || ''))

async function onSubmit() {
  if (!token.value) return showToast('缺少重置令牌')
  if (!newPassword.value || newPassword.value.length < 6) return showToast('新密码至少 6 位')
  if (newPassword.value !== confirmPassword.value) return showToast('两次输入的密码不一致')
  loading.value = true
  try {
    await resetPassword(token.value, newPassword.value)
    showToast('密码已重置，请重新登录')
    router.replace('/login')
  } catch (e: any) {
    showToast(e.message || '重置失败')
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.page { padding-bottom: 20px; }
.helper-text { margin-top: 12px; font-size: 12px; color: #888; }
</style>
