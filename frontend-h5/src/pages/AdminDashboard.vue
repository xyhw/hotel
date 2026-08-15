<template>
  <div class="page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title">移动值守面</div>
      <div class="sub-text">这里保留手机端高频处理动作。复杂分析、预警配置、采集调度、AI 与邮件配置仍建议使用桌面后台。</div>
      <div class="entry-grid">
        <van-button
          v-for="feature in featureEntries"
          :key="feature.id"
          :type="feature.id === 'users' || feature.id === 'monitors' ? 'primary' : 'default'"
          :plain="feature.id !== 'users' && feature.id !== 'monitors'"
          block
          @click="go(feature.path)"
        >
          {{ feature.title }}
        </van-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { adminFeatures } from '../admin/featureMap.js'

const router = useRouter()
const featureEntries = computed(() => adminFeatures)

const go = (path: string) => router.push(path)
</script>

<style scoped>
.sub-text { margin-top: 6px; font-size: 12px; color: #888; line-height: 1.6; }
.entry-grid { display:grid; gap:8px; }
</style>
