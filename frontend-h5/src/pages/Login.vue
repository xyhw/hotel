<template>
  <div class="page auth-page">
    <div class="card auth-intro" style="margin-bottom:12px;">
      <div class="auth-kicker">REVENUE INTELLIGENCE</div>
      <div class="title">把价格、库存、预警和 AI 建议放进同一块移动值守面。</div>
      <div class="helper-text auth-copy">默认保留经典主题，后台切到新版主题后，这里会同步切到更鲜明的情报台风格。</div>
      <div class="auth-points">
        <div class="auth-point">
          <span>监控</span>
          <strong>竞品价格与库存</strong>
        </div>
        <div class="auth-point">
          <span>处理</span>
          <strong>预警与异常波动</strong>
        </div>
        <div class="auth-point">
          <span>动作</span>
          <strong>AI 建议与复盘</strong>
        </div>
      </div>
    </div>

    <div class="card auth-panel" style="margin-bottom:12px;">
      <div class="title">账号登录</div>
      <van-field v-model="loginForm.username" label="账号" placeholder="请输入用户名或邮箱" />
      <van-field v-model="loginForm.password" label="密码" type="password" placeholder="请输入密码" />
      <van-button block type="primary" :loading="loadingLogin" @click="onLogin">登录</van-button>
      <div class="wechat-login-row">
        <van-button block type="success" :loading="loadingWechat" @click="onWechatLogin">微信登录</van-button>
      </div>
      <div class="helper-text">首次使用微信登录将自动创建账号。</div>
      <div class="link-row">
        <span class="link-btn" @click="forgotVisible = true">忘记密码？</span>
      </div>
    </div>

    <div class="card auth-panel">
      <div class="title">注册账号</div>
      <van-field v-model="registerForm.username" label="用户名" placeholder="3-32位，字母数字下划线" />
      <van-field v-model="registerForm.nickname" label="昵称" placeholder="可选" />
      <van-field v-model="registerForm.email" label="邮箱" placeholder="用于找回密码（建议填写）" />
      <van-field v-model="registerForm.password" label="密码" type="password" placeholder="至少6位" />
      <van-button block type="primary" plain :loading="loadingRegister" @click="onRegister">注册并登录</van-button>
    </div>

    <van-popup v-model:show="forgotVisible" round position="bottom" :style="{ padding: '16px 16px 24px', minHeight: '220px' }">
      <div class="popup-title">找回密码</div>
      <van-field v-model="forgotEmail" label="邮箱" placeholder="请输入注册邮箱" />
      <van-button block type="primary" :loading="loadingForgot" @click="onForgotPassword">发送重置邮件</van-button>
      <div class="helper-text">开发环境下如果未配置真实邮件服务，会返回调试用重置链接。</div>
      <div v-if="devResetUrl" class="dev-link">调试链接：{{ devResetUrl }}</div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { showToast } from 'vant'
import { forgotPassword, login, register } from '../services/auth'
import { normalizeRelativeRedirect } from '../../../shared/loginRedirect.mjs'

const router = useRouter()
const route = useRoute()

const loginForm = reactive({ username: '', password: '' })
const registerForm = reactive({ username: '', nickname: '', email: '', password: '' })
const forgotEmail = ref('')
const forgotVisible = ref(false)
const devResetUrl = ref('')
const loadingLogin = ref(false)
const loadingRegister = ref(false)
const loadingForgot = ref(false)
const loadingWechat = ref(false)

function nextPath() {
  return normalizeRelativeRedirect(route.query.redirect, '/')
}

const onLogin = async () => {
  if (!loginForm.username || !loginForm.password) return showToast('请输入账号和密码')
  loadingLogin.value = true
  try {
    await login({ username: loginForm.username, password: loginForm.password })
    showToast('登录成功')
    router.replace(nextPath())
  } catch (e: any) {
    showToast(e.message || '登录失败')
  } finally {
    loadingLogin.value = false
  }
}

const onWechatLogin = async () => {
  loadingWechat.value = true
  try {
    const appId = import.meta.env.VITE_WX_MP_APPID
    const h5BaseUrl = import.meta.env.VITE_H5_BASE_URL || window.location.origin
    
    if (!appId) {
      showToast('微信登录未配置')
      return
    }
    
    // 构建微信授权 URL
    const callbackUrl = `${h5BaseUrl}/auth/callback`
    const encodedCallback = encodeURIComponent(callbackUrl)
    const state = encodeURIComponent(nextPath())
    const scope = 'snsapi_base' // 静默授权
    
    const oauthUrl = `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${appId}&redirect_uri=${encodedCallback}&response_type=code&scope=${scope}&state=${state}#wechat_redirect`
    
    // 跳转到微信授权页
    window.location.href = oauthUrl
  } catch (e: any) {
    showToast(e.message || '微信登录失败')
  } finally {
    loadingWechat.value = false
  }
}

const onRegister = async () => {
  if (!registerForm.username || !registerForm.password) return showToast('请输入用户名和密码')
  loadingRegister.value = true
  try {
    await register({
      username: registerForm.username,
      password: registerForm.password,
      nickname: registerForm.nickname,
      email: registerForm.email,
    })
    showToast('注册成功，已自动登录')
    router.replace(nextPath())
  } catch (e: any) {
    showToast(e.message || '注册失败')
  } finally {
    loadingRegister.value = false
  }
}

async function onForgotPassword() {
  if (!forgotEmail.value) return showToast('请输入邮箱')
  loadingForgot.value = true
  try {
    const res = await forgotPassword(forgotEmail.value)
    devResetUrl.value = String(res?.devResetUrl || '')
    showToast(res?.message || '如果邮箱存在，我们已发送重置邮件')
  } catch (e: any) {
    showToast(e.message || '发送失败')
  } finally {
    loadingForgot.value = false
  }
}
</script>

<style scoped>
.page { padding-bottom: 20px; }
.auth-page { display: grid; gap: 12px; }
.auth-intro { display: grid; gap: 10px; }
.auth-kicker { position: relative; z-index: 1; display: inline-flex; align-self: flex-start; padding: 5px 10px; border-radius: 999px; font-size: 11px; letter-spacing: 0.16em; color: var(--accent-secondary); background: rgba(25, 137, 250, 0.08); }
.auth-copy { margin-top: 0; }
.auth-points { position: relative; z-index: 1; display: grid; gap: 10px; }
.auth-point { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; padding: 10px 0; border-bottom: 1px solid var(--surface-border); }
.auth-point:last-child { border-bottom: none; }
.auth-point span { font-size: 11px; letter-spacing: 0.12em; color: var(--text-soft); }
.auth-point strong { font-size: 13px; line-height: 1.5; color: var(--text-strong); }
.auth-panel { position: relative; }
.wechat-login-row { margin-top: 12px; }
.link-row { margin-top: 10px; text-align: right; }
.link-btn { font-size: 13px; color: var(--accent-primary); }
.popup-title { font-size: 16px; font-weight: 700; margin-bottom: 12px; color: var(--text-strong); }
.helper-text { margin-top: 12px; font-size: 12px; color: var(--text-muted); line-height: 1.6; }
.dev-link { margin-top: 10px; font-size: 12px; color: var(--text-primary); word-break: break-all; }

:global(:root[data-ui-theme='editorial']) .auth-intro {
  background:
    linear-gradient(145deg, rgba(255, 247, 233, 0.95), rgba(255, 251, 244, 0.76)),
    repeating-linear-gradient(0deg, rgba(140, 79, 34, 0.04) 0, rgba(140, 79, 34, 0.04) 1px, transparent 1px, transparent 24px);
}

:global(:root[data-ui-theme='editorial']) .auth-kicker {
  background: rgba(140, 79, 34, 0.1);
}
</style>