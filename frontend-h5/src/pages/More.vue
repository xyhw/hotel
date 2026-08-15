<template>
  <div class="page">
    <div class="card">
      <div class="title">更多</div>
      <van-cell-group>
        <van-cell title="个人资料" is-link to="/profile" />
        <van-cell title="AI建议" is-link to="/analytics" />
        <van-cell title="套餐/订单" is-link to="/orders" />
        <van-cell title="设置" is-link to="/settings" />
        <van-cell v-if="profile.role==='admin'" title="运营后台" is-link to="/admin" />
      </van-cell-group>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive } from 'vue'
import { getProfile } from '../services/profile'

const profile = reactive<any>({})

const load = async () => {
  Object.assign(profile, await getProfile())
}

onMounted(load)
</script>
