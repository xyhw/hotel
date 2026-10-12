<template>
  <div class="page">
    <div class="card">
      <div class="page-head">
        <div class="page-title">携程账号绑定</div>
        <div class="page-sub">绑定后你名下携程酒店的价格采集自动解锁；登录态失效可在此检测并重新扫码</div>
      </div>
    </div>

    <!-- 无私聊身份：二维码无处送达，引导先绑机器人 -->
    <div class="card" v-if="loaded && !hasPushTarget">
      <van-empty image="search" description="未找到你的企微机器人私聊身份" />
      <div class="helper-text">
        登录二维码需要通过企微智能机器人私聊发送。请先在企微里私聊你的智能机器人发送任意消息完成身份绑定，
        然后回到本页发起。
      </div>
    </div>

    <div class="card">
      <div class="title">当前状态</div>
      <van-skeleton :row="2" :loading="!loaded">
        <van-cell-group inset>
          <van-cell title="绑定状态">
            <template #value>
              <van-tag :type="statusTagType" size="large">{{ statusText }}</van-tag>
            </template>
          </van-cell>
          <van-cell title="上次登录" :value="lastLoginText" />
        </van-cell-group>
      </van-skeleton>
      <div class="helper-text">
        哪个账号扫码绑定，就用哪个账号的登录态采集该账号绑定的酒店（携程价格需登录态解锁）。
        登录凭证只保存在服务器本机浏览器目录，不会出现在任何日志或回显中。
      </div>
    </div>

    <div class="card">
      <div class="title">操作</div>
      <van-button
        type="primary"
        block
        :loading="bindingNow"
        :disabled="!hasPushTarget || status === 'rebinding'"
        @click="onBind"
      >
        {{ bindButtonText }}
      </van-button>
      <van-button
        plain
        block
        :loading="probing"
        :disabled="status === 'unbound' || status === 'rebinding'"
        @click="onProbe"
        class="probe-btn"
      >
        检测登录态是否有效
      </van-button>
      <div v-if="probeResult" class="helper-text probe-result">{{ probeResult }}</div>
      <div class="helper-text">
        发起绑定后，登录二维码将通过企微机器人私聊发送（几秒内送达），请在 7 分钟内扫码完成登录；
        扫码成功机器人会立刻反馈「✅ 携程登录成功」。二维码过期会自动重推新码，无需重新发起。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { showFailToast, showSuccessToast, showToast } from 'vant'
import {
  getMyCtripSession,
  bindMyCtrip,
  probeMyCtrip,
  type CtripSessionInfo,
} from '../services/ctrip'

const loading = ref(false)
const probing = ref(false)
const bindingNow = ref(false)
const probeResult = ref('')
const session = ref<CtripSessionInfo | null>(null)

let pollTimer: ReturnType<typeof setInterval> | null = null
let pollCount = 0

const loaded = computed(() => session.value != null)
const status = computed(() => session.value?.status || 'unbound')
const hasPushTarget = computed(() => session.value?.hasPushTarget ?? false)

const statusText = computed(() => {
  switch (status.value) {
    case 'active':
      return '已绑定 · 有效'
    case 'expired':
      return '已失效 · 需重新扫码'
    case 'rebinding':
      return '绑定进行中'
    default:
      return '未绑定'
  }
})

const statusTagType = computed(() => {
  switch (status.value) {
    case 'active':
      return 'success'
    case 'expired':
      return 'danger'
    case 'rebinding':
      return 'warning'
    default:
      return 'default'
  }
})

const bindButtonText = computed(() => {
  if (status.value === 'rebinding') return '二维码已私聊推送，等待扫码…'
  if (status.value === 'active') return '重新绑定（换号/续期）'
  if (status.value === 'expired') return '重新扫码绑定'
  return '发起绑定'
})

const lastLoginText = computed(() => {
  const v = session.value?.lastLoginAt
  if (!v) return '—'
  try {
    return new Date(v).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return '—'
  }
})

async function refresh() {
  try {
    session.value = await getMyCtripSession()
  } catch {
    /* 静默：保留上一次状态 */
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startPolling() {
  stopPolling()
  pollCount = 0
  pollTimer = setInterval(async () => {
    pollCount += 1
    const before = status.value
    await refresh()
    const after = status.value
    if (after === 'active' && before !== 'active') {
      stopPolling()
      showSuccessToast('携程登录成功，采集已解锁')
    } else if (after === 'expired' && before === 'rebinding') {
      stopPolling()
      showFailToast('本次未完成扫码，可重新发起')
    } else if (pollCount >= 100) {
      // 5s × 100 ≈ 8 分钟：扫码窗口（7min）已过，停止轮询让用户自行刷新
      stopPolling()
      showToast('等待超时，请下拉刷新查看最新状态')
    }
  }, 5_000)
}

async function onBind() {
  bindingNow.value = true
  try {
    await bindMyCtrip()
    showSuccessToast('二维码已通过企微私聊发送，请扫码')
    startPolling()
    await refresh()
  } catch (e: any) {
    showFailToast(e?.message || '发起失败')
  } finally {
    bindingNow.value = false
  }
}

async function onProbe() {
  probing.value = true
  probeResult.value = ''
  try {
    const r = await probeMyCtrip()
    if (r.state === 'logged_in') {
      probeResult.value = '✅ 登录态有效，价格采集可正常进行'
    } else if (r.state === 'login_wall') {
      probeResult.value = '⚠️ 登录态已失效，请点击上方按钮重新扫码绑定'
      await refresh()
    } else {
      probeResult.value = `检测未通过：${r.reason || '未知原因，请稍后再试'}`
    }
  } catch (e: any) {
    probeResult.value = `检测失败：${e?.message || '网络异常，请稍后再试'}`
  } finally {
    probing.value = false
  }
}

onMounted(() => {
  loading.value = true
  refresh().finally(() => {
    loading.value = false
  })
  // 处于绑定中（如从其他入口发起后进入本页）：继续轮询等结果
  if (status.value === 'rebinding') startPolling()
})

onUnmounted(stopPolling)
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
  margin-bottom: 12px;
}

.page-head {
  margin-bottom: 4px;
}

.page-title {
  font-size: 18px;
  font-weight: 700;
  color: #222;
}

.page-sub {
  margin-top: 6px;
  font-size: 12px;
  color: #999;
}

.title {
  font-size: 16px;
  font-weight: 700;
  color: #222;
  margin-bottom: 12px;
}

.probe-btn {
  margin-top: 10px;
}

.helper-text {
  margin-top: 12px;
  font-size: 12px;
  color: #888;
  line-height: 1.6;
}

.probe-result {
  padding: 8px 10px;
  border-radius: 8px;
  background: #f5f7fa;
  font-size: 13px;
}
</style>
