<!-- AI 配置（H5 管理后台独立菜单页）——与 PC 管理后台 /ai-settings 功能对等 -->
<template>
  <div class="page">
    <div class="nav-bar">
      <van-icon name="arrow-left" @click="router.back()" />
      <span class="nav-title">AI 配置</span>
    </div>
    <AiEngineConfig />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import AiEngineConfig from '../components/AiEngineConfig.vue'

const router = useRouter()
</script>

<style scoped>
.page { padding: 12px; background: #f7f8fa; min-height: 100vh; }
.nav-bar { display: flex; align-items: center; gap: 10px; padding: 8px 0 12px; }
.nav-title { font-size: 16px; font-weight: 700; color: #1f2d3d; }
</style>
