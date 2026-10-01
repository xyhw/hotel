<template>
  <div class="page">
    <!-- 账户安全 -->
    <div class="card">
      <div class="title">账户安全</div>
      <van-cell-group inset>
        <van-cell title="登录方式" :value="hasPassword ? '密码登录' : '未设置密码'" />
        <van-cell title="邮箱管理" :value="profile.email || '未绑定'" is-link @click="emailVisible = true" />
        <van-cell
          title="发送验证邮件"
          :value="profile.emailVerified ? '已验证' : '去验证'"
          is-link
          @click="handleSendVerify"
          :disabled="!profile.email"
        />
        <van-cell
          :title="hasPassword ? '修改密码' : '设置密码'"
          value="点击操作"
          is-link
          @click="passwordVisible = true"
        />
      </van-cell-group>
      <div class="helper-text" style="padding: 0 4px 0 16px">
        告警通知已拆到独立页:在「我的 → 告警通知」配置推送到企微群。
      </div>
    </div>

    <!-- 弹窗: 邮箱管理 -->
    <van-popup teleport="body" v-model:show="emailVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">邮箱管理</div>
      <van-field v-model="emailForm.email" label="邮箱" placeholder="请输入邮箱" />
      <div class="helper-text">更新邮箱后可接收系统通知和找回密码。</div>
      <div class="popup-actions single">
        <van-button type="primary" block @click="saveEmail" :loading="emailSaving">保存邮箱</van-button>
      </div>
    </van-popup>

    <!-- 弹窗: 密码管理 -->
    <van-popup teleport="body" v-model:show="passwordVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">{{ hasPassword ? '修改密码' : '设置密码' }}</div>
      <van-field
        v-if="hasPassword"
        v-model="passwordForm.currentPassword"
        label="当前密码"
        type="password"
        placeholder="请输入当前密码"
      />
      <van-field v-model="passwordForm.newPassword" label="新密码" type="password" placeholder="至少6位" />
      <van-field v-model="passwordForm.confirmPassword" label="确认密码" type="password" placeholder="请再次输入新密码" />
      <div v-if="!hasPassword" class="helper-text">设置密码后可用于账号密码登录。</div>
      <div class="popup-actions single">
        <van-button type="primary" block @click="savePassword" :loading="passwordSaving">
          {{ hasPassword ? '更新密码' : '保存密码' }}
        </van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
// 账户安全页:只管登录凭证(邮箱/密码),告警通知已拆到 NotifySettings。
import { computed, onMounted, reactive, ref } from 'vue'
import { showToast } from 'vant'
import { getProfile, updateEmail, updatePassword, sendEmailVerification } from '../services/profile'

const profile = reactive<any>({})
const emailForm = reactive({ email: '' })
const passwordForm = reactive({ currentPassword: '', newPassword: '', confirmPassword: '' })
const emailVisible = ref(false)
const passwordVisible = ref(false)
const emailSaving = ref(false)
const passwordSaving = ref(false)

const hasPassword = computed(() => {
  const methods = Array.isArray(profile.authProviders) ? profile.authProviders : []
  return methods.includes('password')
})

async function load() {
  try {
    const p = await getProfile().catch(() => ({}))
    Object.assign(profile, p)
    emailForm.email = p.email || ''
  } catch (e: any) {
    showToast(e.message || '加载失败')
  }
}

async function handleSendVerify() {
  if (!profile.email) {
    showToast('请先绑定邮箱')
    return
  }
  try {
    const res = await sendEmailVerification()
    showToast(res?.message || '验证邮件已发送')
  } catch (e: any) {
    showToast(e.message || '发送验证邮件失败')
  }
}

async function saveEmail() {
  if (!emailForm.email) return showToast('请输入邮箱')
  emailSaving.value = true
  try {
    await updateEmail(emailForm.email)
    showToast('邮箱已更新')
    emailVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e.message || '邮箱更新失败')
  } finally {
    emailSaving.value = false
  }
}

async function savePassword() {
  if (hasPassword.value && !passwordForm.currentPassword) return showToast('请填写当前密码')
  if (!passwordForm.newPassword) return showToast('请输入新密码')
  if (passwordForm.newPassword.length < 6) return showToast('新密码至少 6 位')
  if (passwordForm.newPassword !== passwordForm.confirmPassword) return showToast('两次输入的新密码不一致')
  passwordSaving.value = true
  try {
    await updatePassword(passwordForm.currentPassword, passwordForm.newPassword)
    showToast(hasPassword.value ? '密码已更新' : '密码已设置')
    passwordVisible.value = false
    passwordForm.currentPassword = ''
    passwordForm.newPassword = ''
    passwordForm.confirmPassword = ''
    await load()
  } catch (e: any) {
    showToast(e.message || '密码更新失败')
  } finally {
    passwordSaving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.page {
  padding: 12px;
  background: #f7f8fa;
  min-height: 100vh;
}

.card {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.title {
  font-size: 16px;
  font-weight: 700;
  color: #222;
  margin-bottom: 12px;
}

.popup-title {
  font-size: 16px;
  font-weight: 700;
  margin-bottom: 12px;
  color: #222;
}

.popup-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 16px;
}

.popup-actions.single {
  grid-template-columns: 1fr;
}

.helper-text {
  margin-top: 12px;
  font-size: 12px;
  color: #888;
  line-height: 1.6;
}
</style>
