<template>
  <div class="page">
    <!-- 卡片1: 智能机器人(交互线) -->
    <div class="card">
      <div class="section-group">
        <div class="page-head">
          <div class="page-title">群通知与机器人</div>
          <div class="page-sub">告警推送走群通知 · 群内互动走智能机器人</div>
        </div>

        <!-- 管理员/历史自建:我的机器人(可增删改) -->
        <template v-if="isAdmin || ownBots.length">
          <div class="section-title">{{ isAdmin ? '我的机器人' : '我添加的机器人' }}</div>
          <div class="section-hint">群内指令交互入口 · 换 Secret 即重新启用</div>

          <template v-if="ownBots.length">
            <div v-for="b in ownBots" :key="b.id" class="bot-row">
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
                <!-- B4：免费版存量机器人只读展示（仅保留二维码使用入口），管理操作升级解锁 -->
                <van-button v-if="b.canManage && canUseBot" size="mini" plain @click="openBotEdit(b)">更换凭证</van-button>
                <van-button v-if="b.canManage && canUseBot" size="mini" plain type="danger" @click="removeBot(b)">删除</van-button>
              </div>
            </div>
          </template>
          <!-- BotID/Secret 是 daemon 建长连接的组织级凭证:仅管理员可增删改 -->
          <van-button v-if="isAdmin && canUseBot" block type="primary" size="small" plain @click="openBotAdd" style="margin-top: 4px">
            ＋ 添加机器人
          </van-button>
          <div v-if="isAdmin && !canUseBot" class="section-hint small upgrade-hint">自建机器人为专业版权益，升级专业版后可添加。</div>

          <div v-if="isAdmin" class="section-hint small">
            在企业微信管理后台「安全与管理 → 管理工具 → 智能机器人」创建（选 API 模式 + 使用长连接），
            复制 BotID 与 Secret 粘贴到这里；详情页「去使用」菜单里可获取机器人二维码/链接（永久有效）。
          </div>
        </template>

        <!-- 组织共享机器人:普通用户的主区块,扫码拉群即用 -->
        <template v-if="sharedBots.length">
          <div class="section-title" :style="isAdmin || ownBots.length ? 'margin-top: 16px' : ''">组织共享机器人</div>
          <div class="section-hint">由管理员统一配置 · 扫码把机器人拉进群，即可在群里 @ 它查价格/库存</div>
          <div v-for="b in sharedBots" :key="b.id" class="bot-row">
            <div class="bot-main">
              <div class="bot-name">
                {{ b.label || b.botIdMasked }}
                <van-tag type="primary" plain size="mini">
                  {{ (b as any).groupName ? `组内共享 · ${(b as any).groupName}` : '全站共享' }}
                </van-tag>
              </div>
              <div class="bot-meta">
                <span class="bot-dot" :class="{ on: b.status === 'active' }"></span>
                {{ b.status === 'active' ? '已连接' : '已失效' }}
              </div>
              <div v-if="b.lastError" class="bot-err">{{ b.lastError }}</div>
            </div>
            <div class="bot-ops">
              <van-button size="mini" plain type="primary" @click="openQr(b)">二维码</van-button>
              <van-button v-if="b.canManage" size="mini" plain @click="openBotEdit(b)">更换凭证</van-button>
              <van-button v-if="b.canManage" size="mini" plain type="danger" @click="removeBot(b)">删除</van-button>
            </div>
          </div>
        </template>

        <!-- 普通用户且无共享机器人:明确告知现状,不让用户误以为坏了 -->
        <template v-if="!isAdmin && !sharedBots.length">
          <div class="section-title">群内交互机器人</div>
          <div class="section-hint small">
            暂无组织共享机器人。企微告警私聊需先完成配对；群内互动需联系管理员开通。
          </div>
          <!-- B4：群内交互机器人免费版升级占位（组织共享机器人全员开放不变） -->
          <div v-if="isFree" class="section-hint small upgrade-hint">独享群内交互机器人为专业版权益，升级专业版可解锁。</div>
        </template>
      </div>
    </div>

    <!-- 单聊配对（人视角）：直接与机器人 1 对 1 私聊查询名下全部门店 -->
    <div class="card single-pair-card">
      <div class="section-group">
        <div class="section-title">单聊配对 · 个人助手</div>
        <div class="section-hint">配对后直接在企业微信私聊机器人，可查询你名下所有门店的实时价格、告警与 AI 建议，发送「套餐」可查配额剩余；发送「菜单」可收到可点击的功能卡片</div>

        <div v-if="identityActive" class="identity-active-box">
          <div class="identity-status-line">
            <span class="identity-badge">✓ 已配对</span>
            <span class="identity-meta">企微账号：{{ identityActive.wecomUserid || '已关联' }}</span>
          </div>
          <div class="identity-desc">你已可以直接在企微私聊机器人发送「全部门店」「告警」「建议」「套餐」「采集」「添加酒店」「添加竞对」等指令，或发送「菜单」打开可点击的功能卡片。</div>
          <div class="notify-ops">
            <van-button size="mini" plain type="danger" @click="handleUnpairIdentity">解除配对</van-button>
          </div>
        </div>

        <div v-else class="identity-pair-box">
          <div class="identity-desc">
            第一步：在上方确认已添加企业微信机器人<br />
            第二步：点击下方生成配对口令，并把口令私聊发送给机器人即可完成绑定
          </div>
          <div v-if="identityBotsLoading" class="section-hint small">正在加载可配对机器人…</div>
          <div v-else-if="!identityBots.length" class="identity-desc warn">
            暂无可交互机器人：请先在「机器人管理」添加，或联系管理员启用组织共享机器人。
          </div>
          <div v-else-if="identityBots.length > 1" class="pair-bot-select-row">
            <select v-model="identityBotIndex" class="pair-bot-select">
              <option v-for="(b, i) in identityBots" :key="b.id" :value="i">
                {{ b.label || b.botIdMasked || b.id }}
              </option>
            </select>
          </div>
          <div v-if="pairCodeState.code" class="pair-code-display">
            <div class="pair-code-val">{{ pairCodeState.code }}</div>
            <div class="pair-code-expire">有效至 {{ pairCodeExpiryText }}，过期需重新生成</div>
            <div class="pair-code-actions">
              <van-button size="small" type="primary" @click="copyPairCode">复制口令</van-button>
              <van-button size="small" plain @click="handleGenPairCode">重新生成</van-button>
            </div>
          </div>
          <div v-else class="notify-ops">
            <van-button size="small" type="primary" :loading="pairCodeLoading" :disabled="identityBotsLoading || !identityBots.length" @click="handleGenPairCode">
              生成配对口令
            </van-button>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="section-group">
        <div class="section-title">消息通知 · 一店一群</div>
        <div class="section-hint">每家酒店绑定自己的群，价格告警自动推送到该店群</div>
        <!-- B4：一店一群免费版升级占位；已配置的存量群保持只读展示（状态可见，操作隐藏） -->
        <div v-if="!canGroupNotify" class="section-hint small upgrade-hint">⚠️ 一店一群群通知为专业版权益，升级专业版可解锁；已配置的存量群保持只读展示。</div>

        <div v-if="!hotelRows.length" class="section-hint small">还没有监控中的酒店。</div>

        <div v-for="row in hotelRows" :key="row.hotelId" class="notify-row">
          <div class="notify-head">
            <div class="notify-name">{{ row.hotelName }}</div>
            <van-tag :type="bindingTagType(row)" size="mini">{{ bindingStatusText(row) }}</van-tag>
          </div>
          <div class="dim-line">
            <span :class="['dim', { ok: notifyReady(row) }]">群通知 {{ notifyReady(row) ? '✓' : '未配置' }}</span>
            <span class="dim-sep">·</span>
            <span :class="['dim', { ok: interactReady(row) }]">互动 {{ interactReady(row) ? '✓' : interactText(row) }}</span>
          </div>
          <van-cell title="告警通知" :value="hotelAlertModeLabel(row)" is-link @click="openHotelAlertMode(row)" />
          <div v-if="row.binding && row.binding.status === 'active' && row.binding.lastMsgAt" class="notify-meta">
            群内最近活跃：{{ fromNow(row.binding.lastMsgAt) }}
          </div>
          <div v-if="row.binding?.lastError" class="bot-err">⚠️ 通道异常：{{ row.binding.lastError }}</div>
          <div v-if="canGroupNotify" class="notify-ops">
            <template v-if="!row.binding">
              <van-button size="mini" type="primary" @click="openWebhook(row)">配置通知</van-button>
              <van-button size="mini" plain type="primary" @click="startInteract(row)">启用交互</van-button>
            </template>
            <template v-else>
              <van-button size="mini" :type="row.binding.webhookKeyBound ? 'default' : 'primary'" plain @click="openWebhook(row)">
                {{ row.binding.webhookKeyBound ? '修改通知' : '配置通知' }}
              </van-button>
              <van-button v-if="row.binding.status !== 'active'" size="mini" plain type="primary" @click="regenCode(row)">
                {{ row.binding.codeAlive ? '查看口令' : '重新生成口令' }}
              </van-button>
              <van-button size="mini" plain type="danger" @click="unbind(row)">解绑</van-button>
            </template>
          </div>
        </div>

        <div v-if="bots.length" class="section-hint small">
          配置通知：群设置 → 消息推送 → 添加 → 复制 Webhook 地址贴进来即可（无需拉机器人进群）。<br />
          <span class="hint-multi">多家门店可共用同一个群：把同一个 Webhook 地址分别粘贴到各家店的「配置通知」里即可，告警会带上门店名。</span><br />
          启用交互：把机器人拉进本店群 → 群里发送「@机器人 绑定 口令」→ 机器人回复确认即完成。<br />
          <span class="hint-multi">一个群也可绑定多家门店：在群里发送「@机器人 本群酒店」查看，用「@机器人 切换 2」切换当前查询的门店。</span>
        </div>
        <div v-else-if="hasSharedBot" class="section-hint small">
          组织已提供共享机器人，可直接为酒店配置通知群或启用群内交互。
        </div>
        <div v-else-if="isAdmin" class="section-hint small">先添加机器人（或等待管理员配置组织共享机器人），再为酒店配置通知。</div>
        <div v-else class="section-hint small">暂无可用的组织机器人，请联系管理员配置共享机器人后再启用群内交互。</div>
      </div>
    </div>

    <van-popup teleport="body" v-model:show="hotelAlertModeVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">{{ hotelAlertModeState.hotelName }} · 告警通知</div>
      <van-radio-group v-model="hotelAlertModeState.mode" @change="saveHotelAlertMode">
        <van-cell-group inset>
          <van-cell title="跟随全局默认" clickable @click="saveHotelAlertMode(null)">
            <template #right-icon><van-radio :name="null" /></template>
          </van-cell>
          <van-cell title="仅私聊" clickable @click="saveHotelAlertMode('private')">
            <template #right-icon><van-radio name="private" /></template>
          </van-cell>
          <van-cell title="群 + 私聊" :label="groupModeLabel" :clickable="groupModeClickable" @click="onGroupModeClick()">
            <template #right-icon><van-radio name="both" :disabled="!groupModeClickable" /></template>
          </van-cell>
        </van-cell-group>
      </van-radio-group>
    </van-popup>

    <!-- 弹窗: 添加/更换机器人 -->
    <van-popup teleport="body" v-model:show="botVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">{{ botForm.id ? '更换机器人凭证' : '添加机器人' }}</div>
      <van-field v-if="!botForm.id" v-model="botForm.botId" label="BotID" placeholder="企微机器人详情页的 Bot ID" />
      <van-field v-model="botForm.botSecret" label="Secret" type="password" placeholder="API 模式长连接 Secret" />
      <van-field v-model="botForm.shareLink" label="分享链接" placeholder="选填，用于生成加机器人二维码" />
      <van-field v-model="botForm.label" label="机器人名称" placeholder="必填，如：郑州门店助手" required />
      <div class="helper-text">群告警会提示成员 @ 此名称与系统互动。</div>
      <div v-if="isAdmin" class="helper-text" style="margin-top: 4px">
        添加后可在运营后台「机器人分组」分配给对应企微组织的用户组，按组隔离使用。
      </div>
      <div class="helper-text">Secret 仅用于与企微建立长连接，页面与接口均回显为掩码。</div>
      <div class="popup-actions">
        <van-button block @click="botVisible = false">取消</van-button>
        <van-button type="primary" block @click="saveBot" :loading="botSaving" :disabled="botSaving">保存</van-button>
      </div>
    </van-popup>

    <!-- 弹窗: 群通知 webhook 配置 -->
    <van-popup teleport="body" v-model:show="webhookVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">配置群通知 · {{ webhookState.hotelName }}</div>
      <van-field
        v-model="webhookState.webhookKey"
        label="Webhook"
        placeholder="粘贴群机器人的 webhook 地址或 36 位 Key"
      />
      <div class="guide-box">
        打开本店企微群 → 右上角群设置（「···」）→ 消息推送 → 添加 → 复制 Webhook 地址，
        粘贴到上面输入框即可（完整地址或仅 36 位 Key 都支持）。
      </div>
    <div v-if="webhookState.bound" class="helper-text">
        当前已配置：{{ webhookState.masked || '已配置' }}（发送到该门店绑定群；群内互动请 @{{ webhookState.botLabel || '机器人' }}）
      </div>
      <div class="popup-actions" :class="{ single: !webhookState.bound }">
        <van-button v-if="webhookState.bound" block type="danger" plain @click="clearWebhook" :loading="webhookSaving">
          清除
        </van-button>
        <van-button type="primary" block @click="saveWebhook" :loading="webhookSaving" :disabled="webhookSaving">
          保存
        </van-button>
      </div>
      <div v-if="webhookState.bound" class="popup-actions single">
        <van-button block type="primary" plain @click="testWebhook" :loading="webhookTesting" :disabled="webhookTesting">
          发送测试消息
        </van-button>
      </div>
    </van-popup>

    <!-- 弹窗: 绑定口令 -->
    <van-popup teleport="body" v-model:show="codeVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">绑定口令</div>
      <div class="code-big">{{ codeState.code }}</div>
      <div class="code-exp">有效期至 {{ codeExpiryText }}（过期后重新生成即可）</div>
      <div class="guide-box">
        1. 把机器人拉进「{{ codeState.hotelName }}」的企微群<br />
        2. 在群里发送指令：
        <div class="cmd-copy-card" @click="copyCode">
          <span class="cmd-text">@{{ codeState.botLabel || '机器人' }} 绑定 {{ codeState.code }}</span>
          <span class="cmd-btn">复制指令</span>
        </div>
        3. 机器人回复「已绑定」即完成
      </div>
      <div class="popup-actions">
        <van-button block type="primary" plain @click="copyCode">复制指令</van-button>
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
import { copyToClipboard } from '../utils/clipboard'
import { getNotificationConfig, getProfile } from '../services/profile'
import { usePlanGate, UPGRADE_HINT } from '../composables/usePlanGate'
import {
  addBot,
  createBinding,
  deleteBinding,
  deleteBot,
  listHotelBindings,
  regenerateBindingCode,
  testBindingWebhook,
  updateBindingWebhook,
  updateBot,
  generateIdentityCode,
  listIdentityBots,
  getIdentities,
  deleteIdentity,
  setBindingAlertMode,
  type AibotBotInfo,
  type HotelBindingRow,
  type AibotIdentityInfo,
} from '../services/aibot'

// 角色分流:BotID/Secret 是组织级凭证(daemon 建长连接),仅管理员可管理;
// 普通用户只需配置群通知 + 用二维码把共享机器人拉进群。
const isAdmin = ref(false)
// B4 套餐门控：免费版锁定机器人管理/一店一群/群+私聊（存量只读，真实拦截后端 403 兼容）
const { load: loadPlanGate, isFree, canUseBot, canGroupNotify } = usePlanGate()

// ---- 智能机器人与消息通知 ----
const bots = ref<AibotBotInfo[]>([])
const hotelRows = ref<HotelBindingRow[]>([])
const hasSharedBot = ref(false)
const loading = ref(false)
const botVisible = ref(false)
const botSaving = ref(false)
const botForm = reactive({ id: '', botId: '', botSecret: '', shareLink: '', label: '' })
const codeVisible = ref(false)
const codeState = reactive({ code: '', expireAt: '', hotelName: '', botLabel: '' })
const qrVisible = ref(false)
const qrDataUrl = ref('')

// 群通知 webhook 弹窗
const webhookVisible = ref(false)
const webhookSaving = ref(false)
const webhookTesting = ref(false)
const webhookState = reactive({ bindingId: '', hotelId: '', hotelName: '', botLabel: '', webhookKey: '', bound: false, masked: '' })

// ---- 单聊配对（人视角）----
const alertPushMode = ref<'private' | 'both'>('private')
const hotelAlertModeVisible = ref(false)
const hotelAlertModeState = reactive<{ row: HotelBindingRow | null; hotelName: string; mode: 'private' | 'both' | null }>({ row: null, hotelName: '', mode: null })

function hotelAlertModeLabel(row: HotelBindingRow) {
  const mode = row.binding?.alertMode
  if (!mode) return `跟随全局（${alertPushMode.value === 'both' ? '群 + 私聊' : '仅私聊'}）`
  return mode === 'both' ? '群 + 私聊' : '仅私聊'
}

function openHotelAlertMode(row: HotelBindingRow) {
  hotelAlertModeState.row = row
  hotelAlertModeState.hotelName = row.hotelName
  hotelAlertModeState.mode = row.binding?.alertMode || null
  hotelAlertModeVisible.value = true
}

async function saveHotelAlertMode(mode: 'private' | 'both' | null) {
  const row = hotelAlertModeState.row
  if (!row?.binding) {
    if (mode === 'both') showToast('请先为该门店配置群 Webhook')
    return
  }
  if (mode === 'both' && !notifyReady(row)) {
    showToast('请先为该门店配置群 Webhook')
    return
  }
  const previous = hotelAlertModeState.mode
  hotelAlertModeState.mode = mode
  try {
    const binding = await setBindingAlertMode(row.binding.id, mode)
    row.binding = binding
    hotelAlertModeVisible.value = false
    showToast('门店告警方式已更新')
  } catch (e: any) {
    hotelAlertModeState.mode = previous
    showToast(e.message || '保存失败')
  }
}

const identities = ref<AibotIdentityInfo[]>([])
const identityActive = computed(() => identities.value.find((i) => i.status === 'active') || null)
const pairCodeLoading = ref(false)
const pairCodeState = reactive({ code: '', expireAt: '' })
const identityBots = ref<AibotBotInfo[]>([])
const identityBotIndex = ref(0)
const identityBotsLoading = ref(false)
const pairTargetBot = computed(() => identityBots.value[identityBotIndex.value] || null)
const pairCodeExpiryText = computed(() => {
  if (!pairCodeState.expireAt) return '15 分钟'
  const d = new Date(pairCodeState.expireAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
})

async function loadIdentityBots() {
  identityBotsLoading.value = true
  try {
    identityBots.value = await listIdentityBots()
    identityBotIndex.value = 0
  } catch {
    identityBots.value = []
  } finally {
    identityBotsLoading.value = false
  }
}

async function handleGenPairCode() {
  const targetBot = pairTargetBot.value
  if (!targetBot) {
    showToast('暂无可交互机器人，请先在「机器人管理」添加或联系管理员')
    return
  }
  pairCodeLoading.value = true
  try {
    const res = await generateIdentityCode(targetBot.id)
    pairCodeState.code = res.code
    pairCodeState.expireAt = res.expireAt
    showToast('口令已生成，请在企微私聊发给机器人')
  } catch (e: any) {
    showToast(e.message || '生成口令失败')
  } finally {
    pairCodeLoading.value = false
  }
}

async function copyPairCode() {
  const success = await copyToClipboard(pairCodeState.code)
  if (success) {
    showToast({ message: '口令已复制，直接发给机器人即可', duration: 2000 })
  } else {
    showToast({ message: `请手动复制：${pairCodeState.code}`, duration: 3500 })
  }
}

async function handleUnpairIdentity() {
  if (!identityActive.value) return
  try {
    await showConfirmDialog({
      title: '解除单聊配对',
      message: '解除后私聊机器人将无法查询名下门店，确认解除？',
    })
  } catch {
    return
  }
  try {
    await deleteIdentity(identityActive.value.id)
    showToast('已解除配对')
    pairCodeState.code = ''
    pairCodeState.expireAt = ''
    await load()
  } catch (e: any) {
    showToast(e.message || '解除失败')
  }
}

// 共享机器人:全站共享(存量) + 本组分配的(多企微隔离)
const sharedBots = computed(() => bots.value.filter((b) => b.shared || (b as any).groupName))
// 自己的机器人:自己创建且非全站共享的(未绑定组的个人测试机)
const ownBots = computed(() => bots.value.filter((b) => !b.shared && !(b as any).groupName))

const codeExpiryText = computed(() => {
  if (!codeState.expireAt) return '15 分钟'
  const d = new Date(codeState.expireAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
})

// ---- 双维度状态: 通知(webhook) / 交互(机器人激活) ----
function notifyReady(row: HotelBindingRow) {
  return !!row.binding?.webhookKeyBound
}

function interactReady(row: HotelBindingRow) {
  return row.binding?.status === 'active'
}

function interactText(row: HotelBindingRow) {
  if (!row.binding) return '未启用'
  if (row.binding.status === 'active') return '✓'
  if (row.binding.status === 'pending') return row.binding.codeAlive ? '待激活' : '口令过期'
  return '已失效'
}

function bindingStatusText(row: HotelBindingRow) {
  const s = row.binding?.status
  if (!row.binding) return '未配置'
  if (notifyReady(row) && s === 'active') return '双通道就绪'
  if (notifyReady(row)) return '通知就绪'
  if (s === 'active') return '已激活'
  if (s === 'pending') return '待激活'
  return '已失效'
}

function bindingTagType(row: HotelBindingRow) {
  if (!row.binding) return 'default'
  if (notifyReady(row) && row.binding.status === 'active') return 'success'
  if (notifyReady(row) || row.binding.status === 'active') return 'primary'
  if (row.binding.status === 'pending') return 'warning'
  return 'danger'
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
    const notificationConfig = await getNotificationConfig().catch(() => ({ alertPushMode: 'private' as const }))
    alertPushMode.value = notificationConfig.alertPushMode
    const profileRes = await getProfile().catch(() => null)
    isAdmin.value = ['admin', 'super_admin'].includes(String(profileRes?.role || ''))
    const { hotels, bots: botList, hasSharedBot: shared } = await listHotelBindings()
    bots.value = botList
    hotelRows.value = hotels
    hasSharedBot.value = shared

    // 单聊身份加载
    const idRes = await getIdentities().catch(() => ({ identities: [] }))
    identities.value = idRes.identities || []
    await loadIdentityBots()
  } catch (e: any) {
    showToast(e.message || '加载失败')
    bots.value = []
    hotelRows.value = []
    hasSharedBot.value = false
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
  if (!botForm.label.trim()) return showToast('请填写机器人名称')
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

function showCode(result: { code: string; expireAt: string }, hotelName: string, botLabel = '') {
  Object.assign(codeState, { code: result.code, expireAt: result.expireAt, hotelName, botLabel })
  codeVisible.value = true
}

// ---- 群通知 webhook ----
async function openWebhook(row: HotelBindingRow) {
  Object.assign(webhookState, {
    bindingId: row.binding?.id || '',
    hotelId: row.hotelId,
    hotelName: row.hotelName,
    botLabel: row.binding?.botLabel || bots.value[0]?.label || '机器人',
    webhookKey: '',
    bound: !!row.binding?.webhookKeyBound,
    masked: row.binding?.webhookKeyMasked || '',
  })
  // 没有绑定记录时先创建(通知与交互共用同一条绑定)
  if (!row.binding) {
    try {
      const res = await createBinding({ hotelId: row.hotelId })
      webhookState.bindingId = res.binding.id
    } catch (e: any) {
      showToast(e.message || '创建绑定失败')
      return
    }
  }
  webhookVisible.value = true
}

async function saveWebhook() {
  const key = webhookState.webhookKey.trim()
  if (!key) return showToast('请粘贴 webhook 地址或 Key')
  webhookSaving.value = true
  try {
    const saved = await updateBindingWebhook(webhookState.bindingId, key)
    webhookState.webhookKey = ''
    webhookState.bound = true
    webhookState.masked = saved.webhookKeyMasked || ''
    webhookVisible.value = false
    showToast('通知已配置，告警将推送到该群')
    await load()
    // 保存成功立即发一条测试消息,用户群里亲见才算打通(失败不阻断保存结果)
    await testWebhook(true)
  } catch (e: any) {
    showToast(e.message || '保存失败')
  } finally {
    webhookSaving.value = false
  }
}

// 发送测试消息:silent=true 时不弹「未配置」类提示(用于保存后自动验证)
async function testWebhook(silent = false) {
  if (!webhookState.bindingId) {
    if (!silent) showToast('尚未建立绑定,请先保存 Webhook')
    return
  }
  webhookTesting.value = true
  try {
    const res = await testBindingWebhook(webhookState.bindingId)
    showToast({ message: res.message || '测试消息已发送，请到群里查看', duration: 2500 })
  } catch (e: any) {
    showToast({ message: e.message || '测试消息发送失败', duration: 3000 })
  } finally {
    webhookTesting.value = false
  }
}

async function clearWebhook() {
  try {
    await showConfirmDialog({ title: '清除群通知', message: '清除后该店告警将不再推送到群（交互不受影响），确认？' })
  } catch {
    return
  }
  webhookSaving.value = true
  try {
    await updateBindingWebhook(webhookState.bindingId, '')
    showToast('已清除')
    webhookVisible.value = false
    await load()
  } catch (e: any) {
    showToast(e.message || '清除失败')
  } finally {
    webhookSaving.value = false
  }
}

// ---- 交互线(口令激活) ----
async function startInteract(row: HotelBindingRow) {
  try {
    const res = await createBinding({ hotelId: row.hotelId })
    showCode(res, row.hotelName, res.binding.botLabel)
    await load()
  } catch (e: any) {
    showToast(e.message || '绑定失败')
  }
}

async function regenCode(row: HotelBindingRow) {
  if (!row.binding) return
  try {
    const res = await regenerateBindingCode(row.binding.id)
    showCode(res, row.hotelName, row.binding.botLabel)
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
  const text = `@${codeState.botLabel || '机器人'} 绑定 ${codeState.code}`
  const success = await copyToClipboard(text)
  if (success) {
    showToast({ message: '已复制完整指令，粘贴到群里发送即可', duration: 2500 })
  } else {
    // 降级给出明确提示
    showToast({ message: `请手动长按复制：\n${text}`, duration: 4000 })
  }
}

// B4：群+私聊选项免费版锁定（canGroupNotify=false 时优先升级提示）；Webhook 未配置时保持原禁用逻辑
const groupModeClickable = computed(() => canGroupNotify.value && notifyReady(hotelAlertModeState.row))
const groupModeLabel = computed(() => {
  if (!canGroupNotify.value) return '专业版权益，升级专业版可解锁'
  return notifyReady(hotelAlertModeState.row) ? '先发本店绑定群，之后私聊；群不可用时由私聊兜底' : '请先配置本店群 Webhook'
})
function onGroupModeClick() {
  if (!canGroupNotify.value) {
    showToast(UPGRADE_HINT)
    return
  }
  if (notifyReady(hotelAlertModeState.row)) saveHotelAlertMode('both')
}

onMounted(() => {
  load()
  loadPlanGate()
})
</script>

<style scoped>
.upgrade-hint { color: #fa8c16; }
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

.identity-desc.warn { color: #b45309; }
.pair-bot-select-row { margin: 8px 0 4px; }
.pair-bot-select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 8px;
  background: #fff;
  font-size: 14px;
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

/* 多店共用群提示:弱强调色,避免与主引导抢视线 */
.hint-multi {
  color: #4a7fd6;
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
  margin-bottom: 8px;
}

.bot-main {
  min-width: 0;
}

.bot-name {
  font-size: 14px;
  font-weight: 600;
  color: #222;
  display: flex;
  align-items: center;
  gap: 6px;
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

/* 双维度状态行: 通知 / 交互 */
.dim-line {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
  font-size: 12px;
}

.dim {
  color: #8a919f;
}

.dim.ok {
  color: #389e0d;
  font-weight: 600;
}

.dim-sep {
  color: #c9cdd4;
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

.cmd-copy-card {
  margin: 6px 0;
  padding: 8px 10px;
  background: #fff;
  border: 1px solid #cce4ff;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
}

.cmd-text {
  font-family: 'SF Mono', Menlo, monospace;
  font-weight: 700;
  font-size: 13px;
  color: #1989fa;
  user-select: all;
  -webkit-user-select: all;
  word-break: break-all;
}

.cmd-btn {
  flex-shrink: 0;
  font-size: 11px;
  color: #1989fa;
  background: #f0f7ff;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid #a3c9f7;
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

/* 单聊配对卡片样式 */
.single-pair-card {
  border-left: 3px solid #1989fa;
}

.identity-active-box {
  background: #f6ffed;
  border: 1px solid #b7eb8f;
  border-radius: 8px;
  padding: 12px;
  margin-top: 8px;
}

.identity-status-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.identity-badge {
  font-weight: 700;
  font-size: 13px;
  color: #389e0d;
}

.identity-meta {
  font-size: 12px;
  color: #4e5969;
}

.identity-desc {
  font-size: 12px;
  color: #555;
  line-height: 1.6;
  margin-top: 6px;
}

.identity-pair-box {
  background: #fafbfc;
  border: 1px solid #eef0f3;
  border-radius: 8px;
  padding: 12px;
  margin-top: 8px;
}

.pair-code-display {
  margin-top: 10px;
  padding: 12px;
  background: #fff;
  border: 1px solid #d9e8ff;
  border-radius: 6px;
  text-align: center;
}

.pair-code-val {
  font-family: 'SF Mono', Menlo, monospace;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: 2px;
  color: #1989fa;
}

.pair-code-expire {
  font-size: 11px;
  color: #8a919f;
  margin-top: 4px;
}

.pair-code-actions {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin-top: 10px;
}
</style>
