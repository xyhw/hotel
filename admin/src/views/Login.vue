<template>
  <div class="login-container">
    <div class="login-box">
      <div class="login-header">
        <div class="logo-emoji">🏨</div>
        <h1>HotelRadar 管理后台</h1>
        <p>酒店数据专家 · 运营决策支持</p>
      </div>
      <el-form ref="formRef" :model="form" :rules="rules" size="large">
        <el-form-item prop="account">
          <el-input
            v-model="form.account"
            placeholder="管理员账号或邮箱"
            prefix-icon="User"
            clearable
            @keyup.enter="handleLogin"
          />
        </el-form-item>
        <el-form-item prop="password">
          <el-input
            v-model="form.password"
            type="password"
            placeholder="请输入密码"
            show-password
            clearable
            @keyup.enter="handleLogin"
          />
        </el-form-item>
        <el-form-item>
          <el-button
            type="primary"
            :loading="loading"
            @click="handleLogin"
            style="width: 100%"
          >
            登录
          </el-button>
        </el-form-item>
      </el-form>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useAuthStore } from '../stores/auth'
import { login } from '../api/auth'
import { normalizeRelativeRedirect } from '../../../shared/loginRedirect.mjs'

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()
const formRef = ref(null)
const loading = ref(false)

const form = reactive({
  account: '',
  password: ''
})

const rules = {
  account: [{ required: true, message: '请输入账号或邮箱', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
}

function nextPath() {
  return normalizeRelativeRedirect(route.query.redirect, '/')
}

async function handleLogin() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return
  loading.value = true
  try {
    const res = await login({
      account: form.account,
      username: form.account,
      password: form.password,
    })
    authStore.setToken(res.token)
    const user = res.user || null
    if (!user || !['admin', 'super_admin'].includes(String(user.role || ''))) {
      authStore.logout()
      throw new Error('当前账号没有后台访问权限')
    }
    authStore.user = user
    ElMessage.success('登录成功')
    router.replace(nextPath())
  } catch (e) {
    ElMessage.error(e?.message || '登录失败，请检查账号')
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.login-container {
  min-height: 100vh;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
  display: flex;
  align-items: center;
  justify-content: center;
}

.login-box {
  background: #fff;
  border-radius: 12px;
  padding: 48px 40px;
  width: 420px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
}

.login-header {
  text-align: center;
  margin-bottom: 36px;
}

.login-header h1 {
  font-size: 22px;
  font-weight: 700;
  color: #1a1a2e;
  margin-bottom: 8px;
}

.login-header p {
  font-size: 13px;
  color: #909399;
}

.login-footer {
  text-align: center;
  margin-top: 16px;
}
</style>
