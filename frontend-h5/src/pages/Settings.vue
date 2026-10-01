<template>
  <div class="page">
    <!-- 账户安全 -->
    <div class="card">
      <div class="title">账户安全</div>
      <van-cell-group inset>
        <van-cell title="登录方式" :value="hasPassword ? '密码登录' : '未设置密码'" />
        <van-cell title="邮箱管理" :value="profile.email || '未绑定'" is-link @click="emailVisible = true" />
        <van-cell 
          title="发送验证邮件" 
          :value="profile.emailVerified ? '已验证' : '去验证'" 
          is-link 
          @click="handleSendVerify"
          :disabled="!profile.email"
        />
        <van-cell 
          :title="hasPassword ? '修改密码' : '设置密码'" 
          value="点击操作" 
          is-link 
          @click="passwordVisible = true" 
        />
      </van-cell-group>
    </div>

    <!-- 弹窗: 邮箱管理 -->
    <van-popup teleport="body" v-model:show="emailVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">邮箱管理</div>
      <van-field v-model="emailForm.email" label="邮箱" placeholder="请输入邮箱" />
      <div class="helper-text">更新邮箱后可接收系统通知和找回密码。</div>
      <div class="popup-actions single">
        <van-button type="primary" block @click="saveEmail" :loading="emailSaving">保存邮箱</van-button>
      </div>
    </van-popup>

    <!-- 告警通知 -->
    <div class="card">
      <div class="title">告警通知</div>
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
      <div v-if="pushNotEnabled" class="push-warn">
        ⚠️ 你已关闭群推送，但还配着企微群机器人，告警不会进群。
        <button type="button" class="push-warn-btn" @click="saveChannel(null)">恢复群推送</button>
      </div>
      <div class="helper-text" style="padding: 0 4px 0 16px">
        企微群机器人：企业微信群右上角「···」→「消息推送」→「添加」，复制 Webhook 地址粘贴到此处。
        企微群通知：在「我的 → 智能机器人与群通知」为每家酒店配置通知群，告警按店推送到各自群，支持群里 @ 机器人查询与处理。
      </div>
    </div>

    <!-- 弹窗: 通知方式 -->
    <van-popup teleport="body" v-model:show="channelVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">通知方式</div>
      <van-cell-group inset>
        <van-cell title="应用内(关闭群推送)" :value="notif.pushChannel === 'app' ? '当前' : ''" clickable @click="saveChannel('app')" />
        <van-cell title="企微群通知(默认)" :value="notif.pushChannel === 'aibot' || notif.pushChannel == null ? '当前' : ''" clickable @click="saveChannel(null)" />
        <van-cell title="企业微信群机器人" :value="notif.pushChannel === 'wecom_bot' ? '当前' : ''" clickable @click="saveChannel('wecom_bot')" />
      </van-cell-group>
      <div v-if="notif.pushChannel === 'app'" class="helper-text">已关闭群推送，告警只在打开应用时看到。</div>
      <div v-else-if="notif.pushChannel == null" class="helper-text">默认走企微群通知：酒店群已配置就会推送，未配置则不打扰。</div>
      <div v-else-if="notif.pushChannel === 'aibot'" class="helper-text">
        告警按酒店推送到各自的通知群；需先在「我的 → 智能机器人与群通知」配置至少一个通知群（当前就绪 {{ notif.aibotActiveCount || 0 }} 个）。
      </div>
      <div v-else class="helper-text">告警将推送到已绑定的企微群，支持 @ 指定成员。</div>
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

    <!-- 弹窗: 密码管理 -->
    <van-popup teleport="body" v-model:show="passwordVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">{{ hasPassword ? '修改密码' : '设置密码' }}</div>
      <van-field
        v-if="hasPassword"
        v-model="passwordForm.currentPassword"
        label="当前密码"
        type="password"
        placeholder="请输入当前密码"
      />
      <van-field v-model="passwordForm.newPassword" label="新密码" type="password" placeholder="至少6位" />
      <van-field v-model="passwordForm.confirmPassword" label="确认密码" type="password" placeholder="请再次输入新密码" />
      <div v-if="!hasPassword" class="helper-text">设置密码后可用于账号密码登录。</div>
      <div class="popup-actions single">
        <van-button type="primary" block @click="savePassword" :loading="passwordSaving">
          {{ hasPassword ? '更新密码' : '保存密码' }}
        </van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { showToast, showSuccessToast } from 'vant'
import { getProfile, updateEmail, updatePassword, sendEmailVerification, getNotificationConfig, updateNotificationConfig, testWecomBot } from '../services/profile'

const profile = reactive<any>({})
const emailForm = reactive({ email: '' })
const passwordForm = reactive({ currentPassword: '', newPassword: '', confirmPassword: '' })
const emailVisible = ref(false)
const passwordVisible = ref(false)
const emailSaving = ref(false)
const passwordSaving = ref(false)

const hasPassword = computed(() => {
  const methods = Array.isArray(profile.authProviders) ? profile.authProviders : []
  return methods.includes('password')
})

// ---- 告警通知 ----
const notif = reactive<any>({
  pushChannel: null,
  wecomBotKeyBound: false,
  wecomBotKeyMasked: '',
  wecomMentionMobile: '',
  aibotBotCount: 0,
  aibotActiveCount: 0,
})
const channelVisible = ref(false)
const wecomVisible = ref(false)
const mentionVisible = ref(false)
const wecomKeyInput = ref('')
const wecomSaving = ref(false)
const mentionInput = ref('')
const mentionSaving = ref(false)

const notifChannelLabel = computed(() => {
  if (notif.pushChannel === 'wecom_bot') return notif.wecomBotKeyBound ? '企微群机器人' : '待绑定'
  if (notif.pushChannel === 'app') return '应用内'
  if (notif.pushChannel === 'aibot' || notif.pushChannel == null) return '企微群通知'
  return '企微群通知'
})

// 用户明确关掉群推送、但还留着 webhook:提醒他们可以一键恢复
const pushNotEnabled = computed(() => notif.pushChannel === 'app' && notif.wecomBotKeyBound)

const aibotChannelLabel = computed(() => {
  const ready = Number(notif.aibotActiveCount || 0)
  const bots = Number(notif.aibotBotCount || 0)
  if (!bots) return '未添加机器人'
  if (!ready) return '待配置通知群'
  return `已就绪 · ${ready} 个通知群`
})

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

async function load() {
  try {
    const p = await getProfile().catch(() => ({}))
    Object.assign(profile, p)
    emailForm.email = p.email || ''
  } catch (e: any) {
    showToast(e.message || '加载失败')
  }
}

async function handleSendVerify() {
  if (!profile.email) {
    showToast('请先绑定邮箱')
    return
  }
  try {
    const res = await sendEmailVerification()
    showToast(res?.message || '验证邮件已发送')
  } catch (e: any) {
    showToast(e.message || '发送验证邮件失败')
  }
}

async function saveEmail() {
  if (!emailForm.email) return showToast('请输入邮箱')
  emailSaving.value = true
  try {
    await updateEmail(emailForm.email)
    showToast('邮箱已更新')
    emailVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e.message || '邮箱更新失败')
  } finally {
    emailSaving.value = false
  }
}

async function savePassword() {
  if (hasPassword.value && !passwordForm.currentPassword) return showToast('请填写当前密码')
  if (!passwordForm.newPassword) return showToast('请输入新密码')
  if (passwordForm.newPassword.length < 6) return showToast('新密码至少 6 位')
  if (passwordForm.newPassword !== passwordForm.confirmPassword) return showToast('两次输入的新密码不一致')
  passwordSaving.value = true
  try {
    await updatePassword(passwordForm.currentPassword, passwordForm.newPassword)
    showToast(hasPassword.value ? '密码已更新' : '密码已设置')
    passwordVisible.value = false
    passwordForm.currentPassword = ''
    passwordForm.newPassword = ''
    passwordForm.confirmPassword = ''
    await load()
  } catch (e: any) {
    showToast(e.message || '密码更新失败')
  } finally {
    passwordSaving.value = false
  }
}

onMounted(() => {
  load()
  loadNotif()
})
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