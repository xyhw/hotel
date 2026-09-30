<template>
  <div class="page">
    <!-- 卡片1: 智能机器人(集团级) -->
    <div class="card">
      <div class="section-group">
        <div class="page-head">
          <div class="page-title">智能机器人与群通知</div>
          <div class="page-sub">机器人 = 集团级系统入口 · 一店一群告警推送</div>
        </div>

        <div class="section-title">智能机器人</div>
        <div class="section-hint">系统操作与互动入口 · 一个账号一台，旗下全部分店共用</div>

        <template v-if="bots.length">
          <div v-for="b in bots" :key="b.id" class="bot-row">
            <div class="bot-main">
              <div class="bot-name">{{ b.label || b.botIdMasked }}</div>
              <div class="bot-meta">
                <span class="bot-dot" :class="{ on: b.status === 'active' }"></span>
                {{ b.status === 'active' ? '已连接' : '已失效' }}
              </div>
              <div v-if="b.lastError" class="bot-err">{{ b.lastError }}</div>
            </div>
            <div class="bot-ops">
              <van-button size="mini" plain type="primary" @click="openQr(b)">二维码</van-button>
              <van-button size="mini" plain @click="openBotEdit(b)">更换凭证</van-button>
              <van-button size="mini" plain type="danger" @click="removeBot(b)">删除</van-button>
            </div>
          </div>
        </template>
        <van-button v-else block type="primary" size="small" @click="openBotAdd">＋ 添加机器人</van-button>

        <div class="section-hint small">
          在企业微信管理后台「安全与管理 → 管理工具 → 智能机器人」创建（选 API 模式 + 使用长连接），
          复制 BotID 与 Secret 粘贴到这里；详情页「去使用」菜单里可获取机器人二维码/链接（永久有效）。
        </div>
      </div>
    </div>

    <!-- 卡片2: 消息通知(一店一群) -->
    <div class="card">
      <div class="section-group">
        <div class="section-title">消息通知 · 一店一群</div>
        <div class="section-hint">每家酒店绑定自己的通知群，告警自动推送到该店群里</div>

        <div v-if="!hotelRows.length" class="section-hint small">还没有监控中的酒店。</div>

        <div v-for="row in hotelRows" :key="row.hotelId" class="notify-row">
          <div class="notify-head">
            <div class="notify-name">{{ row.hotelName }}</div>
            <van-tag :type="bindingTagType(row)" size="mini">{{ bindingStatusText(row) }}</van-tag>
          </div>
          <div v-if="row.binding && row.binding.status === 'active'" class="notify-meta">
            通知群已激活{{ row.binding.lastMsgAt ? ` · ${fromNow(row.binding.lastMsgAt)}活跃` : '' }}
          </div>
          <div v-else-if="row.binding" class="notify-meta">
            {{ row.binding.codeAlive ? '口令已生成，等待在群里激活' : '口令已过期，请重新生成' }}
          </div>
          <div class="notify-ops">
            <template v-if="!row.binding">
              <van-button size="mini" type="primary" @click="bindHotel(row)">绑定通知群</van-button>
            </template>
            <template v-else>
              <van-button v-if="row.binding.status !== 'active'" size="mini" type="primary" @click="regenCode(row)">
                重新生成口令
              </van-button>
              <van-button size="mini" plain type="danger" @click="unbind(row)">解绑</van-button>
            </template>
          </div>
        </div>

        <div v-if="bots.length" class="section-hint small">
          绑定流程：生成口令 → 把机器人拉进本店群 → 在群里发送「@机器人 绑定 HR-XXXXXX」→ 变绿色即完成。
        </div>
        <div v-else class="section-hint small">先添加机器人，再为每家酒店绑定通知群。</div>
      </div>
    </div>

    <!-- 弹窗: 添加/更换机器人 -->
    <van-popup teleport="body" v-model:show="botVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">{{ botForm.id ? '更换机器人凭证' : '添加机器人' }}</div>
      <van-field v-if="!botForm.id" v-model="botForm.botId" label="BotID" placeholder="企微机器人详情页的 Bot ID" />
      <van-field v-model="botForm.botSecret" label="Secret" type="password" placeholder="API 模式长连接 Secret" />
      <van-field v-model="botForm.shareLink" label="分享链接" placeholder="选填，用于生成加机器人二维码" />
      <van-field v-model="botForm.label" label="备注名" placeholder="选填，如：郑州区机器人" />
      <div class="helper-text">Secret 仅用于与企微建立长连接，页面与接口均回显为掩码。</div>
      <div class="popup-actions">
        <van-button block @click="botVisible = false">取消</van-button>
        <van-button type="primary" block @click="saveBot" :loading="botSaving" :disabled="botSaving">保存</van-button>
      </div>
    </van-popup>

    <!-- 弹窗: 绑定口令 -->
    <van-popup teleport="body" v-model:show="codeVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">绑定口令</div>
      <div class="code-big">{{ codeState.code }}</div>
      <div class="code-exp">有效期至 {{ codeExpiryText }}（过期后重新生成即可）</div>
      <div class="guide-box">
        1. 把机器人拉进「{{ codeState.hotelName }}」的企微群<br />
        2. 在群里发送：<b>@机器人 绑定 {{ codeState.code }}</b><br />
        3. 机器人回复「已绑定」即完成
      </div>
      <div class="popup-actions">
        <van-button block @click="copyCode">复制口令</van-button>
        <van-button block type="primary" @click="codeVisible = false">知道了</van-button>
      </div>
    </van-popup>

    <!-- 弹窗: 机器人二维码 -->
    <van-popup teleport="body" v-model:show="qrVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">加机器人二维码</div>
      <div class="qr-box">
        <img v-if="qrDataUrl" :src="qrDataUrl" class="qr-img" alt="机器人二维码" />
        <div v-else class="section-hint small">该机器人未填写分享链接，无法生成二维码。</div>
      </div>
      <div class="helper-text">手机企业微信扫码即可添加机器人（官方二维码长期有效）。</div>
      <div class="popup-actions single">
        <van-button type="primary" block @click="qrVisible = false">关闭</van-button>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { showConfirmDialog, showToast } from 'vant'
import QRCode from 'qrcode'
import {
  addBot,
  createBinding,
  deleteBinding,
  deleteBot,
  listHotelBindings,
  regenerateBindingCode,
  updateBot,
  type AibotBotInfo,
  type HotelBindingRow,
} from '../services/aibot'

// ---- 智能机器人与消息通知 ----
const bots = ref<AibotBotInfo[]>([])
const hotelRows = ref<HotelBindingRow[]>([])
const loading = ref(false)
const botVisible = ref(false)
const botSaving = ref(false)
const botForm = reactive({ id: '', botId: '', botSecret: '', shareLink: '', label: '' })
const codeVisible = ref(false)
const codeState = reactive({ code: '', expireAt: '', hotelName: '' })
const qrVisible = ref(false)
const qrDataUrl = ref('')

const codeExpiryText = computed(() => {
  if (!codeState.expireAt) return '15 分钟'
  const d = new Date(codeState.expireAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
})

function bindingStatusText(row: HotelBindingRow) {
  const s = row.binding?.status
  if (!row.binding) return '未配置'
  if (s === 'active') return '已激活'
  if (s === 'pending') return '待激活'
  return '已失效'
}

function bindingTagType(row: HotelBindingRow) {
  const s = row.binding?.status
  if (s === 'active') return 'success'
  if (s === 'pending') return 'warning'
  if (s === 'invalid') return 'danger'
  return 'default'
}

// 相对时间:用于展示「最近活跃」
function fromNow(iso: string) {
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return ''
  const mins = Math.floor((Date.now() - t) / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins} 分钟前`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

async function load() {
  loading.value = true
  try {
    const { hotels, bots: botList } = await listHotelBindings()
    bots.value = botList
    hotelRows.value = hotels
  } catch (e: any) {
    showToast(e.message || '加载失败')
    bots.value = []
    hotelRows.value = []
  } finally {
    loading.value = false
  }
}

function openBotAdd() {
  Object.assign(botForm, { id: '', botId: '', botSecret: '', shareLink: '', label: '' })
  botVisible.value = true
}

function openBotEdit(b: AibotBotInfo) {
  Object.assign(botForm, { id: b.id, botId: '', botSecret: '', shareLink: b.shareLink || '', label: b.label || '' })
  botVisible.value = true
}

async function saveBot() {
  if (!botForm.id && !botForm.botId.trim()) return showToast('请填写 BotID')
  if (!botForm.botSecret.trim()) return showToast('请填写 Secret')
  botSaving.value = true
  try {
    if (botForm.id) {
      await updateBot(botForm.id, {
        botSecret: botForm.botSecret.trim(),
        shareLink: botForm.shareLink.trim(),
        label: botForm.label.trim(),
      })
      showToast('已更新，正在重连')
    } else {
      await addBot({
        botId: botForm.botId.trim(),
        botSecret: botForm.botSecret.trim(),
        shareLink: botForm.shareLink.trim(),
        label: botForm.label.trim(),
      })
      showToast('机器人已添加，约 15 秒内建立连接')
    }
    botVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e.message || '保存失败')
  } finally {
    botSaving.value = false
  }
}

async function removeBot(b: AibotBotInfo) {
  try {
    await showConfirmDialog({ title: '删除机器人', message: '删除后该机器人将停止推送，确认？' })
  } catch {
    return
  }
  try {
    await deleteBot(b.id)
    showToast('已删除')
    await load()
  } catch (e: any) {
    showToast(e.message || '删除失败')
  }
}

async function openQr(b: AibotBotInfo) {
  qrDataUrl.value = ''
  qrVisible.value = true
  if (!b.shareLink) return
  try {
    qrDataUrl.value = await QRCode.toDataURL(b.shareLink, { width: 240, margin: 1 })
  } catch {
    qrDataUrl.value = ''
  }
}

function showCode(result: { code: string; expireAt: string }, hotelName: string) {
  Object.assign(codeState, { code: result.code, expireAt: result.expireAt, hotelName })
  codeVisible.value = true
}

async function bindHotel(row: HotelBindingRow) {
  try {
    const res = await createBinding({ hotelId: row.hotelId })
    showCode(res, row.hotelName)
    await load()
  } catch (e: any) {
    showToast(e.message || '绑定失败')
  }
}

async function regenCode(row: HotelBindingRow) {
  if (!row.binding) return
  try {
    const res = await regenerateBindingCode(row.binding.id)
    showCode(res, row.hotelName)
    await load()
  } catch (e: any) {
    showToast(e.message || '生成失败')
  }
}

async function unbind(row: HotelBindingRow) {
  if (!row.binding) return
  try {
    await showConfirmDialog({ title: '解绑通知群', message: `解除后「${row.hotelName}」的告警将不再推送到群里，确认？` })
  } catch {
    return
  }
  try {
    await deleteBinding(row.binding.id)
    showToast('已解绑')
    await load()
  } catch (e: any) {
    showToast(e.message || '解绑失败')
  }
}

async function copyCode() {
  const text = `@机器人 绑定 ${codeState.code}`
  try {
    await navigator.clipboard.writeText(text)
    showToast('已复制，粘贴到群里发送即可')
  } catch {
    showToast(text)
  }
}

onMounted(load)
</script>

<style scoped>
.page-head {
  margin-bottom: 14px;
}

.page-title {
  font-size: 17px;
  font-weight: 700;
  color: #222;
}

.page-sub {
  font-size: 12px;
  color: #8a919f;
  margin-top: 4px;
}

.section-group {
  margin-bottom: 16px;
}

.section-group:last-child {
  margin-bottom: 0;
}

.section-title {
  font-size: 13px;
  color: #888;
  margin-bottom: 8px;
  padding-left: 4px;
}

/* 弹窗样式 */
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

/* ---- 智能机器人 / 消息通知 ---- */
.section-hint {
  font-size: 12px;
  color: #8a919f;
  line-height: 1.6;
  padding: 0 4px;
  margin-bottom: 10px;
}

.section-hint.small {
  font-size: 11px;
  margin-top: 10px;
  margin-bottom: 0;
}

.section-hint b {
  color: #333;
}

.bot-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #eef0f3;
  border-radius: 10px;
  background: #fafbfc;
}

.bot-main {
  min-width: 0;
}

.bot-name {
  font-size: 14px;
  font-weight: 600;
  color: #222;
}

.bot-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #4e5969;
  margin-top: 4px;
}

.bot-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d0d3d9;
}

.bot-dot.on {
  background: #389e0d;
  box-shadow: 0 0 0 3px rgba(56, 158, 13, 0.15);
}

.bot-err {
  font-size: 11px;
  color: #cf1322;
  margin-top: 4px;
  line-height: 1.5;
  word-break: break-all;
}

.bot-ops {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.notify-row {
  padding: 10px 0;
  border-bottom: 1px solid #f5f6f7;
}

.notify-row:last-of-type {
  border-bottom: none;
}

.notify-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.notify-name {
  font-size: 14px;
  font-weight: 600;
  color: #222;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notify-meta {
  font-size: 12px;
  color: #8a919f;
  margin-top: 4px;
}

.notify-ops {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.code-big {
  font-family: 'SF Mono', Menlo, monospace;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: 2px;
  color: #1989fa;
  text-align: center;
  padding: 14px 0 6px;
}

.code-exp {
  font-size: 12px;
  color: #d46b08;
  text-align: center;
}

.guide-box {
  margin-top: 14px;
  padding: 12px;
  background: #f0f7ff;
  border: 1px dashed #a3c9f7;
  border-radius: 8px;
  font-size: 12px;
  color: #4e5969;
  line-height: 1.9;
}

.qr-box {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 120px;
}

.qr-img {
  width: 240px;
  height: 240px;
  display: block;
}
</style>
