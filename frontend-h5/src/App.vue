<template>
  <div class="app-shell">
    <div class="shell-ornament shell-ornament-a" aria-hidden="true" />
    <div class="shell-ornament shell-ornament-b" aria-hidden="true" />
    <router-view />
  </div>
  <van-tabbar v-if="showTabbar" v-model="active" route class="app-tabbar">
    <van-tabbar-item to="/">首页</van-tabbar-item>
    <van-tabbar-item to="/monitors">监控列表</van-tabbar-item>
    <van-tabbar-item to="/alerts">预警</van-tabbar-item>
    <van-tabbar-item to="/analytics">AI建议</van-tabbar-item>
    <van-tabbar-item to="/profile">我的</van-tabbar-item>
  </van-tabbar>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'

const active = ref(0)
const route = useRoute()
const showTabbar = computed(() => {
  if (route.path === '/login' || route.path === '/reset-password' || route.path === '/verify-email') return false
  return !route.path.startsWith('/admin')
})
</script>

<style>
.app-shell {
  min-height: 100vh;
  position: relative;
}

.shell-ornament {
  position: fixed;
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  transition: opacity 220ms ease;
}

:root[data-ui-theme='editorial'] .shell-ornament {
  opacity: 1;
}

.shell-ornament-a {
  top: 96px;
  left: 18px;
  width: 88px;
  height: 88px;
  border: 1px solid rgba(140, 79, 34, 0.18);
  border-radius: 24px;
  transform: rotate(12deg);
}

.shell-ornament-b {
  right: 18px;
  bottom: 120px;
  width: 116px;
  height: 116px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(208, 154, 61, 0.15) 0%, rgba(208, 154, 61, 0) 72%);
}

.app-tabbar {
  backdrop-filter: blur(18px);
  border-top: 1px solid var(--tabbar-border);
  background: var(--tabbar-bg);
}

.app-tabbar .van-tabbar-item__text {
  font-size: 11px;
  letter-spacing: 0.02em;
}
</style>
