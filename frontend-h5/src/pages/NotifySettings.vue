<template>
  <div class="page">
    <div class="card">
      <div class="page-head">
        <div class="page-title">告警通知</div>
        <div class="page-sub">价格/库存告警推送到企微群，不用打开 App 也能第一时间看到</div>
      </div>
    </div>

    <div class="card">
      <div class="title">企微提醒</div>
      <van-cell-group inset>
        <van-cell title="默认通知方式" :value="alertModeLabel" is-link @click="alertModeVisible = true" />
      </van-cell-group>
      <div class="helper-text">
        告警记录始终保存在应用内。仅私聊通知已配对的个人；群 + 私聊会先通知各门店绑定群，再通知个人，群发送失败时由私聊兜底。
        可在「智能机器人与群通知」为单家门店单独设置。
      </div>
    </div>

    <div class="card">
      <div class="title">采集播报</div>
      <van-cell-group inset>
        <van-cell
          title="播报频率"
          :value="scrapeModeLabel"
          is-link
          @click="scrapeVisible = true"
        />
      </van-cell-group>
      <div class="helper-text" style="padding: 0 4px 0 16px">
        控制个人采集播报；不影响应用内告警记录，也不关闭门店群播报。
      </div>
    </div>

    <van-popup teleport="body" v-model:show="alertModeVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">默认通知方式</div>
      <van-radio-group v-model="notif.alertPushMode" @change="saveAlertMode">
        <van-cell-group inset>
          <van-cell title="仅私聊" clickable @click="saveAlertMode('private')">
            <template #right-icon><van-radio name="private" /></template>
          </van-cell>
          <van-cell title="群 + 私聊" clickable @click="saveAlertMode('both')">
            <template #right-icon><van-radio name="both" /></template>
          </van-cell>
        </van-cell-group>
      </van-radio-group>
      <div class="helper-text">群通知发送到每家门店绑定的 Webhook；同一群配置多家门店时，会分别收到对应门店的告警。</div>
    </van-popup>

    <!-- 弹窗: 采集播报频率 -->
    <van-popup v-model:show="scrapeVisible" round position="bottom">
      <div class="popup-title">采集播报频率</div>
      <van-cell-group inset>
        <van-cell title="每次采集都播报" :value="notif.scrapeNotifyMode === 'every' || !notif.scrapeNotifyMode ? '当前' : ''" clickable @click="saveScrapeMode('every')" />
        <van-cell title="每天一次(AI 日报)" :value="notif.scrapeNotifyMode === 'daily' ? '当前' : ''" clickable @click="saveScrapeMode('daily')" />
        <van-cell title="不播报(仅告警)" :value="notif.scrapeNotifyMode === 'alerts_only' ? '当前' : ''" clickable @click="saveScrapeMode('alerts_only')" />
      </van-cell-group>
      <div class="helper-text">「每天一次」：下午 2 点后首次采集生成 AI 定价日报，一天一份。「不播报」：只保留价格/库存告警。</div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
// 告警通知独立页:从账户安全页拆出,职责单一——只管「告警往哪推」。
// 普通用户的心智:配好群地址就能收告警,无需关心机器人凭证(归管理员)。
import { computed, onMounted, reactive, ref } from 'vue'
import { showToast, showSuccessToast } from 'vant'
import { getNotificationConfig, updateNotificationConfig } from '../services/profile'

const notif = reactive<any>({
  alertPushMode: 'private',
  scrapeNotifyMode: 'every',
  aibotBotCount: 0,
  aibotActiveCount: 0,
})
const alertModeVisible = ref(false)
const scrapeVisible = ref(false)

const alertModeLabel = computed(() => notif.alertPushMode === 'both' ? '群 + 私聊' : '仅私聊')

const scrapeModeLabel = computed(() => {
  if (notif.scrapeNotifyMode === 'daily') return '每天一次(AI 日报)'
  if (notif.scrapeNotifyMode === 'alerts_only') return '不播报(仅告警)'
  return '每次采集都播报'
})

async function saveAlertMode(mode: 'private' | 'both') {
  const previous = notif.alertPushMode
  notif.alertPushMode = mode
  try {
    const cfg = await updateNotificationConfig({ alertPushMode: mode })
    Object.assign(notif, cfg)
    alertModeVisible.value = false
    showToast('默认告警通知方式已更新')
  } catch (e: any) {
    notif.alertPushMode = previous
    showToast(e.message || '保存失败')
  }
}

async function saveScrapeMode(mode: string) {
  try {
    const cfg = await updateNotificationConfig({ scrapeNotifyMode: mode as any })
    Object.assign(notif, cfg)
    scrapeVisible.value = false
    showToast(mode === 'daily' ? '已切换为每天一次' : mode === 'alerts_only' ? '已关闭采集播报' : '已切换为每次采集播报')
  } catch (e: any) {
    showToast(e.message || '切换失败')
  }
}

async function loadNotif() {
  try {
    const cfg = await getNotificationConfig()
    Object.assign(notif, cfg)
  } catch {}
}

onMounted(loadNotif)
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

.push-warn {
  margin: 8px 16px 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fff1f0;
  color: #cf1322;
  font-size: 12px;
  line-height: 1.6;
}

.push-warn-btn {
  margin-left: 6px;
  border: none;
  background: transparent;
  color: #1677ff;
  font-size: 12px;
  font-weight: 600;
  padding: 0;
}
</style>
