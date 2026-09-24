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
    saveAuthToken(token)
    showToast('登录成功')
    const redirect = (route.query.redirect as string) || '/'
    router.replace(redirect)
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