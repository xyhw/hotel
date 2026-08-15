<template>
  <div class="page auth-page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title">微信登录授权</div>
      <div class="sub-text">正在跳转微信授权...</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { showToast } from 'vant'
import { saveAuthToken } from '../../../shared/authToken.mjs'

const router = useRouter()
const route = useRoute()
const loading = ref(true)

async function init() {
  loading.value = true

  try {
    // 从 URL 参数获取 token
    const token = route.query.token as string
    const userId = route.query.userId as string
    const error = route.query.error as string
    const message = route.query.message as string

    if (error) {
      showToast(message || '授权失败')
      setTimeout(() => {
        router.replace('/login')
      }, 1500)
      return
    }

    if (token) {
      // 保存 token
      saveAuthToken(token)
      showToast('登录成功')
      
      // 跳转到首页或原页面
      setTimeout(() => {
        const redirect = route.query.redirect as string || '/'
        router.replace(redirect)
      }, 500)
      return
    }

    // 没有 token，需要发起微信授权
    await startOAuth()
  } catch (e: any) {
    showToast(e.message || '授权失败')
    setTimeout(() => {
      router.replace('/login')
    }, 1500)
  } finally {
    loading.value = false
  }
}

async function startOAuth() {
  try {
    // 获取当前路径作为授权后跳转地址
    const currentPath = window.location.pathname + window.location.search
    
    // 构建微信授权 URL
    const appId = import.meta.env.VITE_WX_MP_APPID || ''
    const h5BaseUrl = import.meta.env.VITE_H5_BASE_URL || ''
    
    if (!appId) {
      throw new Error('公众号未配置')
    }

    // 回调地址
    const callbackUrl = `${h5BaseUrl}/auth/callback`
    const encodedCallback = encodeURIComponent(callbackUrl)
    const state = encodeURIComponent(currentPath)
    
    // 微信授权 URL
    const scope = 'snsapi_base' // 静默授权
    const oauthUrl = `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${appId}&redirect_uri=${encodedCallback}&response_type=code&scope=${scope}&state=${state}#wechat_redirect`
    
    // 跳转到微信授权页
    window.location.href = oauthUrl
  } catch (e: any) {
    showToast(e.message || '授权失败')
    router.replace('/login')
  }
}

onMounted(init)
</script>

<style scoped>
.auth-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
}
.sub-text {
  margin-top: 8px;
  color: #666;
  font-size: 14px;
}
</style>