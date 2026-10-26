<template>
  <div class="page auth-page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title">微信登录已下线</div>
      <div class="sub-text">微信一键登录功能暂时关闭，请使用账号密码登录。</div>
      <van-button block type="primary" style="margin-top:16px;" @click="goLogin">返回登录</van-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useRouter, useRoute } from 'vue-router'
import { showToast } from 'vant'
import { saveAuthToken } from '../../../shared/authToken.mjs'
import { exchangeMagicLogin } from '../services/auth'

const router = useRouter()
const route = useRoute()

// 历史链接可能携带 token 参数（旧版回调直接带 token 回跳）
// 为兼容极少数旧链接，若仍带有效 token 则照常落地，否则提示已下线
async function init() {
  const token = route.query.token as string
  const error = route.query.error as string
  if (error) {
    showToast((route.query.message as string) || '授权失败')
    return
  }
  if (token) {
    // 免密登录（2026-10-26）：magic token 一次性换取正式 JWT 后落地。
    // 链接不含 JWT——泄露最多被消费一次，10 分钟后失效。
    // 旧版微信回调直带 JWT 的兼容路径随微信登录下线一并废止。
    try {
      const res = await exchangeMagicLogin(token)
      saveAuthToken(res.token)
      showToast('登录成功')
      const redirect = (route.query.redirect as string) || '/'
      router.replace(redirect)
    } catch (e: any) {
      showToast(e?.response?.data?.error || '链接已失效，请回飞书重新发送「登录」')
      router.replace('/login')
    }
  }
  // 无 token 时不再发起微信授权，页面展示下线提示
}

function goLogin() {
  router.replace('/login')
}

init()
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