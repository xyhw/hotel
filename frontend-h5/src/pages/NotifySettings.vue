<template>
  <div class="page">
    <div class="card">
      <div class="page-head">
        <div class="page-title">告警通知</div>
        <div class="page-sub">价格/库存告警推送到企微群，不用打开 App 也能第一时间看到</div>
      </div>
    </div>

    <div class="card">
      <div class="title">通知方式</div>
      <van-cell-group inset>
        <van-cell
          title="通知方式"
          :value="notifChannelLabel"
          is-link
          @click="channelVisible = true"
        />
        <van-cell
          v-if="notif.pushChannel !== 'wecom_bot' && notif.pushChannel !== 'app'"
          title="企微群通知"
          :value="aibotChannelLabel"
          is-link
          to="/robot-notice"
        />
        <van-cell
          title="企微群机器人"
          :value="notif.wecomBotKeyBound ? `已绑定 ${notif.wecomBotKeyMasked}` : '未绑定'"
          is-link
          @click="openWecomPopup"
        />
        <van-cell
          v-if="notif.pushChannel === 'wecom_bot'"
          title="@ 提醒手机号"
          :value="notif.wecomMentionMobile || '未设置'"
          is-link
          @click="mentionVisible = true"
        />
      </van-cell-group>
      <div class="helper-text" style="padding: 0 4px 0 16px">
        采集播报频率：每次采集后推送一份数据报告；选「每天一次」则只在下午生成 AI 日报。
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
        每次采集后推送本店房价、竞对比较；选「每天一次」则改为下午生成 AI 定价日报。
      </div>
    </div>

    <div class="card">
      <div class="title">通知方式</div>
      <van-cell-group inset>
        <van-cell
          title="通知方式"
          :value="notifChannelLabel"
          is-link
          @click="channelVisible = true"
        />
      </van-cell-group>
      <div v-if="pushNotEnabled" class="push-warn">
        ⚠️ 你已关闭群推送，但还配着企微群机器人，告警不会进群。
        <button type="button" class="push-warn-btn" @click="saveChannel(null)">恢复群推送</button>
      </div>
      <div class="helper-text" style="padding: 0 4px 0 16px">
        默认走企微群通知：每家酒店配置自己的群（群设置 → 消息推送 → 添加 → 复制 Webhook 地址），
        告警按店推送到各自群。企微群机器人为兜底通道，所有告警推到同一个群。
      </div>
    </div>
    <!-- 弹窗: 通知方式 -->
    <van-popup teleport="body" v-model:show="channelVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">通知方式</div>
      <van-cell-group inset>
        <van-cell title="企微群通知(默认)" :value="notif.pushChannel === 'aibot' || notif.pushChannel == null ? '当前' : ''" clickable @click="saveChannel(null)" />
        <van-cell title="应用内(关闭群推送)" :value="notif.pushChannel === 'app' ? '当前' : ''" clickable @click="saveChannel('app')" />
        <van-cell title="企业微信群机器人" :value="notif.pushChannel === 'wecom_bot' ? '当前' : ''" clickable @click="saveChannel('wecom_bot')" />
      </van-cell-group>
      <div v-if="notif.pushChannel === 'app'" class="helper-text">已关闭群推送，告警只在打开应用时看到。</div>
      <div v-else-if="notif.pushChannel == null" class="helper-text">默认走企微群通知：酒店群已配置就会推送，未配置则不打扰。</div>
      <div v-else-if="notif.pushChannel === 'aibot'" class="helper-text">
        告警按酒店推送到各自的通知群；需先在「智能机器人与群通知」配置至少一个通知群（当前就绪 {{ notif.aibotActiveCount || 0 }} 个）。
      </div>
      <div v-else class="helper-text">告警将推送到已绑定的企微群，支持 @ 指定成员。</div>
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

    <!-- 弹窗: 企微机器人绑定 -->
    <van-popup teleport="body" v-model:show="wecomVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">企微群机器人</div>
      <van-field
        v-model="wecomKeyInput"
        label="Webhook"
        placeholder="粘贴群机器人 Webhook 地址或 key"
        clearable
      />
      <div class="helper-text">
        企业微信群右上角点「···」→「消息推送」→「添加」，复制 Webhook 地址粘贴到此处。
      </div>
      <div class="popup-actions">
        <van-button type="primary" block @click="saveWecomKey" :loading="wecomSaving">保存并验证</van-button>
      </div>
      <div v-if="notif.wecomBotKeyBound" class="popup-actions">
        <van-button type="danger" plain block @click="unbindWecomKey" :loading="wecomSaving">解绑机器人</van-button>
      </div>
    </van-popup>

    <!-- 弹窗: @ 提醒手机号 -->
    <van-popup teleport="body" v-model:show="mentionVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">@ 提醒手机号</div>
      <van-field
        v-model="mentionInput"
        label="手机号"
        placeholder="企微内手机号,多个用逗号分隔,最多 3 个"
        clearable
      />
      <div class="helper-text">告警推送时将 @ 这些企微成员，适合值班/负责人提醒。</div>
      <div class="popup-actions single">
        <van-button type="primary" block @click="saveMention" :loading="mentionSaving">保存</van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
// 告警通知独立页:从账户安全页拆出,职责单一——只管「告警往哪推」。
// 普通用户的心智:配好群地址就能收告警,无需关心机器人凭证(归管理员)。
import { computed, onMounted, reactive, ref } from 'vue'
import { showToast, showSuccessToast } from 'vant'
import { getNotificationConfig, updateNotificationConfig, testWecomBot } from '../services/profile'

const notif = reactive<any>({
  pushChannel: null,
  wecomBotKeyBound: false,
  wecomBotKeyMasked: '',
  wecomMentionMobile: '',
  scrapeNotifyMode: 'every',
  aibotBotCount: 0,
  aibotActiveCount: 0,
})
const channelVisible = ref(false)
const wecomVisible = ref(false)
const mentionVisible = ref(false)
const scrapeVisible = ref(false)
const wecomKeyInput = ref('')
const wecomSaving = ref(false)
const mentionInput = ref('')
const mentionSaving = ref(false)

const notifChannelLabel = computed(() => {
  if (notif.pushChannel === 'wecom_bot') return notif.wecomBotKeyBound ? '企微群机器人' : '待绑定'
  if (notif.pushChannel === 'app') return '应用内'
  return '企微群通知'
})

// 用户明确关掉群推送、但还留着 webhook:提醒他们可以一键恢复
const pushNotEnabled = computed(() => notif.pushChannel === 'app' && notif.wecomBotKeyBound)

const aibotChannelLabel = computed(() => {
  const ready = Number(notif.aibotActiveCount || 0)
  const bots = Number(notif.aibotBotCount || 0)
  if (!bots) return '待配置'
  if (!ready) return '待配置通知群'
  return `已就绪 · ${ready} 个通知群`
})

const scrapeModeLabel = computed(() => {
  if (notif.scrapeNotifyMode === 'daily') return '每天一次(AI 日报)'
  if (notif.scrapeNotifyMode === 'alerts_only') return '不播报(仅告警)'
  return '每次采集都播报'
})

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

async function saveChannel(channel: string | null) {
  try {
    const cfg = await updateNotificationConfig({ pushChannel: channel })
    Object.assign(notif, cfg)
    channelVisible.value = false
    const label = channel === 'wecom_bot' ? '已切换到企微群机器人' : channel === 'app' ? '已关闭群推送' : '已切换到企微群通知'
    showToast(label)
  } catch (e: any) {
    showToast(e.message || '切换失败')
  }
}

async function loadNotif() {
  try {
    const cfg = await getNotificationConfig()
    Object.assign(notif, cfg)
    mentionInput.value = cfg.wecomMentionMobile || ''
  } catch {}
}

function openWecomPopup() {
  wecomKeyInput.value = ''
  wecomVisible.value = true
}

async function saveWecomKey() {
  if (!wecomKeyInput.value.trim()) return showToast('请粘贴 Webhook 地址')
  wecomSaving.value = true
  try {
    await updateNotificationConfig({ wecomBotKey: wecomKeyInput.value.trim() })
    // 绑定即发测试消息:群内亲见才算成功
    const t = await testWecomBot()
    showSuccessToast(t?.message || '测试消息已发送，请到群里查看')
    await loadNotif()
    wecomVisible.value = false
  } catch (e: any) {
    const msg = e?.response?.data?.error || e.message || '绑定失败'
    if (e?.response?.data?.errorType === 'invalid_key') {
      showToast('key 已失效，请在企微群里重新复制 Webhook 地址')
    } else {
      showToast(msg)
    }
  } finally {
    wecomSaving.value = false
  }
}

async function unbindWecomKey() {
  wecomSaving.value = true
  try {
    const cfg = await updateNotificationConfig({ wecomBotKey: '' })
    Object.assign(notif, cfg)
    showToast('已解绑')
    wecomVisible.value = false
  } catch (e: any) {
    showToast(e.message || '解绑失败')
  } finally {
    wecomSaving.value = false
  }
}

async function saveMention() {
  mentionSaving.value = true
  try {
    const cfg = await updateNotificationConfig({ wecomMentionMobile: mentionInput.value.trim() })
    Object.assign(notif, cfg)
    showToast('已保存')
    mentionVisible.value = false
  } catch (e: any) {
    showToast(e.message || '保存失败')
  } finally {
    mentionSaving.value = false
  }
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
