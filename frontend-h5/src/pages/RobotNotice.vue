<template>
  <div class="page">
    <div class="card">
      <div class="section-group">
        <div class="page-head">
          <div class="page-title">我的通知</div>
          <div class="page-sub">告警、查价、AI 建议，直接发到你的聊天里</div>
        </div>
      </div>
    </div>

    <van-tabs v-model:active="noticeTab" class="notice-tabs">
      <van-tab title="私聊通知">
      <!-- 单聊配对（人视角）：直接与机器人 1 对 1 私聊查询名下全部门店 -->
      <div id="single-pair-card" class="card single-pair-card">
        <div class="section-group">
          <div class="section-title">私聊通知 · 个人助手</div>
          <div class="section-hint">跟机器人配对一次，告警、实时价格、AI 建议就直接发到你的聊天里，随时问它</div>

          <div v-for="it in activeIdentities" :key="it.id" class="identity-active-box">
            <div class="identity-status-line">
              <span class="identity-badge">✓ 已配对</span>
              <span class="bot-platform-badge" :class="it.platform === 'feishu' ? 'feishu' : 'wecom'">{{ it.platform === 'feishu' ? '飞书' : '企微' }}</span>
              <span class="identity-meta">{{ it.platform === 'feishu' ? (it.feishuOpenId || '已关联') : (it.wecomUserid || '已关联') }}</span>
            </div>
            <div class="identity-desc">搞定！在{{ it.platform === 'feishu' ? '飞书' : '企微' }}里找到机器人，发「菜单」看它能帮你做什么。</div>
            <div class="notify-ops">
              <van-button size="mini" plain type="danger" @click="handleUnpairIdentity(it)">解除配对</van-button>
            </div>
          </div>

          <div v-if="identityBotsLoading" class="section-hint small">正在获取可用机器人…</div>
          <div v-else-if="!identityBots.length && !activeIdentities.length" class="identity-pair-box">
            <div class="identity-desc warn">还没有可用的机器人，请联系管理员开通</div>
          </div>
          <div v-else-if="!pairableBots.length" class="identity-pair-box">
            <div class="identity-desc">企微和飞书都能收到你的告警了。想换机器人？先解除，再重新配对。</div>
          </div>
          <div v-else class="identity-pair-box">
            <div class="identity-desc">
              <template v-if="pairIsFeishu">
                ① 点下方「打开飞书机器人」，跟它开个聊天（<b>不用加机器人</b>，点确认就行）<br />
                ② 生成口令，复制后发给机器人，马上就配好
              </template>
              <template v-else>
                你的企微机器人<b>已经在公司里了</b>，直接私聊就行：<br />
                ① 生成口令 ② 复制发给机器人，搞定
              </template>
            </div>
            <div class="pair-step-title">① 选机器人</div>
              <div class="pair-bot-list">
                <div
                  v-for="(b, i) in pairableBots"
                  :key="b.id"
                  :class="['pair-bot-card', { active: identityBotIndex === i }]"
                  @click="identityBotIndex = i"
                >
                  <span class="bot-platform-badge" :class="b.platform === 'feishu' ? 'feishu' : 'wecom'">
                    {{ b.platform === 'feishu' ? '飞书' : '企微' }}
                  </span>
                  <div class="pair-bot-card-main">
                    <div class="pair-bot-card-name">{{ b.label || b.botIdMasked || b.id }}</div>
                    <div class="pair-bot-card-desc">
                      {{ b.platform === 'feishu' ? '不用加机器人，跟它聊天就行' : '在公司里，私聊发口令就行' }}
                    </div>
                  </div>
                  <span class="pair-bot-check">{{ identityBotIndex === i ? '✓' : '' }}</span>
                </div>
              </div>
              <!-- 第 2 步:生成口令并发送 -->
              <div class="pair-step-title" style="margin-top: 14px">② 发口令给它</div>
              <div v-if="pairTargetBot" class="pair-target-line">
                口令将发给：<span class="bot-platform-badge" :class="pairIsFeishu ? 'feishu' : 'wecom'">{{ pairIsFeishu ? '飞书' : '企微' }}</span><b>{{ pairTargetBot.label || '机器人' }}</b>
              </div>
              <div v-if="pairIsFeishu && pairTargetBot?.applink" class="notify-ops" style="margin-top: 8px">
                <van-button size="small" type="primary" plain @click="openFeishuBot">🪽 打开飞书机器人</van-button>
              </div>
              <div v-if="pairCodeState.code" class="pair-code-display">
                <div class="pair-code-val">{{ pairCodeState.code }}</div>
                <div class="pair-code-expire">{{ pairCodeExpiryText }} 前有效，过期再点一次就行</div>
                <div class="pair-code-hint">把上面 6 个数字发给机器人（只发这 6 个数字）。这是<strong>私聊口令</strong>，跟门店群的「绑定」口令不是同一个</div>
                <div class="pair-code-actions">
                  <van-button size="small" type="primary" @click="copyPairCode">复制口令</van-button>
                  <van-button v-if="pairCodeState.applink" size="small" type="primary" plain @click="openFeishuApplink">🪽 去飞书发送</van-button>
                  <van-button size="small" plain @click="handleGenPairCode">重新生成</van-button>
                </div>
              </div>
              <div v-else class="notify-ops">
                <van-button size="small" type="primary" :loading="pairCodeLoading" :disabled="identityBotsLoading || !identityBots.length" @click="handleGenPairCode">
                  生成口令
                </van-button>
              </div>
          </div>
        </div>
      </div>

      </van-tab>
      <van-tab title="群通知">
      <div class="card">
        <div class="section-group">
          <div class="section-title">群通知 · 按门店</div>
          <div class="section-hint">告警发到你门店的企微群；没建群的店，发你私聊。飞书群开发中</div>
          <!-- B4：一店一群免费版升级占位；已配置的存量群保持只读展示（状态可见，操作隐藏） -->
          <div v-if="!canGroupNotify" class="section-hint small upgrade-hint">⚠️ 群通知是专业版权益，升级即可解锁；已建好的群不受影响</div>

          <div v-if="!hotelRows.length" class="section-hint small">你还没有在监控的门店</div>

          <!-- 多店先选门店（参照「我的门店」模式）；单店直接配置 -->
          <template v-if="hotelRows.length > 1 && !selectedHotelRow">
            <div class="pair-step-title">选择门店</div>
            <div class="pair-bot-list">
              <div v-for="row in hotelRows" :key="row.hotelId" class="pair-bot-card" @click="selectedHotelId = row.hotelId">
                <div class="pair-bot-card-main">
                  <div class="pair-bot-card-name">{{ row.hotelName }}</div>
                  <div class="pair-bot-card-desc">群通知 {{ notifyReady(row) ? '✓ 已配置' : '未配置' }} · {{ bindingStatusText(row) }}</div>
                </div>
                <span class="pair-bot-check">›</span>
              </div>
            </div>
          </template>
          <div v-else-if="hotelRows.length > 1" class="hotel-config-head">
            <van-button size="mini" plain @click="selectedHotelId = ''">‹ 返回门店列表</van-button>
            <b>{{ selectedHotelRow?.hotelName }}</b>
          </div>

          <div v-for="row in displayRows" :key="row.hotelId" class="notify-row">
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
            <div v-if="row.binding?.lastError" class="bot-err">⚠️ 发送失败：{{ row.binding.lastError }}</div>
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
            建群通知：企微群「···」→ 消息推送 → 添加 → 复制 Webhook 地址贴进来<br />
            <span class="hint-multi">多家门店可共用同一个群：把同一个 Webhook 地址分别粘贴到各家店的「配置通知」里即可，告警会带上门店名。</span><br />
            启用交互：把机器人拉进本店群 → 群里发送「@机器人 绑定 口令」→ 机器人回复确认即完成。<br />
            <span class="hint-multi">一个群也可绑定多家门店：在群里发送「@机器人 本群酒店」查看，用「@机器人 切换 2」切换当前查询的门店。</span>
          </div>
          <div v-else-if="hasSharedBot" class="section-hint small">
            公司已有共享机器人，建群就能用
          </div>
          <div v-else-if="isAdmin" class="section-hint small">请先在运营后台「机器人管理」添加机器人</div>
          <div v-else class="section-hint small">还没有可用机器人，请联系管理员开通</div>
        </div>
      </div>


      </van-tab>
      <van-tab title="机器人" v-if="sharedBots.length || isAdmin || ownBots.length">
      <div class="card">
        <div class="section-group">
          <div class="section-title">可用机器人</div>

          <!-- 管理员/历史自建:我的机器人(可增删改) -->
          <template v-if="isAdmin || ownBots.length">
            <div class="section-title">{{ isAdmin ? '我的机器人' : '我添加的机器人' }}</div>
            <div class="section-hint">拉进企微群就能用</div>

            <template v-if="ownBots.length">
              <div v-for="b in ownBots" :key="b.id" class="bot-row">
                <div class="bot-main">
                  <div class="bot-name"><span class="bot-platform-badge wecom">企微</span>{{ b.label || b.botIdMasked }}</div>
                  <div class="bot-meta">
                    <span class="bot-dot" :class="{ on: b.status === 'active' }"></span>
                    {{ b.status === 'active' ? '已连接' : '已失效' }}
                  </div>
                  <div v-if="b.lastError" class="bot-err">{{ b.lastError }}</div>
                </div>
                <div class="bot-ops">
                  <van-button size="mini" plain type="primary" @click="openQr(b)">二维码</van-button>
                </div>
              </div>
            </template>

            <!-- 飞书自建应用机器人（管理员添加） -->
            <template v-if="isAdmin && adminFeishuApps.length">
              <div v-for="fa in adminFeishuApps" :key="fa.id" class="bot-row">
                <div class="bot-main">
                  <div class="bot-name"><span class="bot-platform-badge feishu">飞书</span>{{ fa.name }}</div>
                  <div class="bot-meta">
                    <span
                      class="bot-dot"
                      :class="{
                        on: fa.connectionStatus === 'connected',
                        reconnecting: fa.connectionStatus === 'reconnecting',
                        off: fa.connectionStatus !== 'connected' && fa.connectionStatus !== 'reconnecting'
                      }"
                    ></span>
                    {{ feishuConnText(fa) }}
                    <span class="bot-sub-meta mono">{{ fa.appId }}</span>
                  </div>
                  <div v-if="fa.lastError" class="bot-err">{{ fa.lastError }}</div>
                </div>
                <div class="bot-ops">
                  <van-button size="mini" plain type="primary" @click="openFeishuLink(fa)">打开飞书</van-button>
                </div>
              </div>
            </template>
            <!-- 机器人凭证(企微 BotID/Secret、飞书 AppID/AppSecret)属组织级配置,统一收归运营后台 -->
            <div v-if="isAdmin" class="section-hint small">
              机器人凭证请在<strong>运营后台 → 机器人管理</strong>配置（可切换企微/飞书）。
              你只需要在「私聊通知」页跟机器人配对，就能收告警、查数据。
            </div>
          </template>

          <!-- 组织共享机器人:普通用户的主区块,扫码拉群即用 -->
          <template v-if="sharedBots.length">
            <div class="section-title" :style="isAdmin || ownBots.length ? 'margin-top: 16px' : ''">组织共享机器人</div>
            <div class="section-hint">扫码拉进群，群里 @ 它就能查价格</div>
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
              </div>
            </div>
          </template>

          <!-- 普通用户且无共享机器人:明确告知现状,不让用户误以为坏了 -->
          <template v-if="!isAdmin && !sharedBots.length">
            <div class="section-title">群内交互机器人</div>
            <div class="section-hint small">
              暂无共享机器人。私聊收告警不受影响；群内互动请联系管理员开通
            </div>
            <!-- B4：群内交互机器人免费版升级占位（组织共享机器人全员开放不变） -->
            <div v-if="isFree" class="section-hint small upgrade-hint">独享群内交互机器人为专业版权益，升级专业版可解锁。</div>
          </template>
        </div>
      </div>
      </van-tab>
    </van-tabs>
    <van-popup teleport="body" v-model:show="hotelAlertModeVisible" round position="bottom" :style="{ padding: '16px 16px 24px' }">
      <div class="popup-title">{{ hotelAlertModeState.hotelName }} · 告警通知</div>
      <van-radio-group v-model="hotelAlertModeState.mode" @change="saveHotelAlertMode">
        <van-cell-group inset>
          <van-cell title="跟随全局默认" clickable @click="hotelAlertModeState.mode = null">
            <template #right-icon><van-radio :name="null" /></template>
          </van-cell>
          <van-cell title="仅私聊" clickable @click="hotelAlertModeState.mode = 'private'">
            <template #right-icon><van-radio name="private" /></template>
          </van-cell>
          <van-cell title="群 + 私聊" :label="groupModeLabel" :clickable="groupModeClickable" @click="onGroupModeClick()">
            <template #right-icon><van-radio name="both" :disabled="!groupModeClickable" /></template>
          </van-cell>
        </van-cell-group>
      </van-radio-group>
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
      <div class="popup-title">门店群口令（在群里用）</div>
      <div class="code-big">{{ codeState.code }}</div>
      <div class="code-exp">有效期至 {{ codeExpiryText }}（过期后重新生成即可）</div>
      <div class="pair-code-hint">⚠️ 这个口令<strong>在群里用</strong>：拉机器人进群，在群里发送。想私聊收告警？到「私聊通知」页配对</div>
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
import { resolveAlertModeAction } from '../utils/alertModeGuard.js'
import { getNotificationConfig, getProfile } from '../services/profile'
import { usePlanGate, UPGRADE_HINT } from '../composables/usePlanGate'
import {
  createBinding,
  deleteBinding,
  listHotelBindings,
  regenerateBindingCode,
  testBindingWebhook,
  updateBindingWebhook,
  generateIdentityCode,
  listIdentityBots,
  getIdentities,
  deleteIdentity,
  setBindingAlertMode,
  type AibotBotInfo,
  type HotelBindingRow,
  type AibotIdentityInfo,
} from '../services/aibot'
import {
  getFeishuApps,
  type FeishuAppRow,
} from '../services/admin'

// 角色分流:BotID/Secret 是组织级凭证(daemon 建长连接),仅管理员可管理;
// 普通用户只需配置群通知 + 用二维码把共享机器人拉进群。
const isAdmin = ref(false)
// B4 套餐门控：免费版锁定机器人管理/一店一群/群+私聊（存量只读，真实拦截后端 403 兼容）
const { load: loadPlanGate, isFree, canUseBot, canGroupNotify } = usePlanGate()

// ---- 智能机器人与消息通知 ----
const bots = ref<AibotBotInfo[]>([])
const adminFeishuApps = ref<FeishuAppRow[]>([])
const hotelRows = ref<HotelBindingRow[]>([])
const hasSharedBot = ref(false)
const loading = ref(false)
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
  // 决策守卫：能存则存，不能存说清原因（禁止静默——无绑定门店旧实现直接 return 无反馈）
  const decision = resolveAlertModeAction({
    mode,
    hasBinding: !!row?.binding,
    canGroup: canGroupNotify.value,
    groupReady: notifyReady(row),
  })
  if (decision.type === 'upgrade') {
    showToast(UPGRADE_HINT)
    return
  }
  if (decision.type === 'toast') {
    showToast(decision.message)
    return
  }
  if (!row?.binding) return // 类型收窄（守卫判 save 时必有余 binding）
  try {
    const binding = await setBindingAlertMode(row.binding.id, mode)
    row.binding = binding
    hotelAlertModeVisible.value = false
    showToast('门店告警方式已更新')
  } catch (e: any) {
    showToast(e.message || '保存失败')
  }
}

const identities = ref<AibotIdentityInfo[]>([])
// 多平台身份并列（2026-10-17 拍板：「全部选择」=企微+飞书双平台都收，各自解绑）
const activeIdentities = computed(() => identities.value.filter((i) => i.status === 'active'))
const activePlatforms = computed(() => new Set(activeIdentities.value.map((i) => i.platform || 'wecom')))
// 向导只列未配对平台的机器人（防重复配对，换绑先解）
const pairableBots = computed(() => identityBots.value.filter((b) => !activePlatforms.value.has(b.platform || 'wecom')))
const pairCodeLoading = ref(false)
const pairCodeState = reactive({ code: '', expireAt: '', applink: '' })
const identityBots = ref<AibotBotInfo[]>([])
const identityBotIndex = ref(0)
const identityBotsLoading = ref(false)
// 配对目标基于 pairableBots；索引越界时兑底第一张卡
const pairTargetBot = computed(() => pairableBots.value[identityBotIndex.value] || pairableBots.value[0] || null)
// 平台感知:飞书机器人引导文案与唤起按钮不同
const pairIsFeishu = computed(() => pairTargetBot.value?.platform === 'feishu')
// 页签与门店选择（2026-10-17 拍板：三页签架构 + 多店先选门店）
const noticeTab = ref(0)
const selectedHotelId = ref('')
const selectedHotelRow = computed(() => hotelRows.value.find((r) => r.hotelId === selectedHotelId.value) || null)
// 单店直接配置；多店先选门店，选中后只渲染该店——同一套配置结构复用
const displayRows = computed(() => (hotelRows.value.length > 1 ? (selectedHotelRow.value ? [selectedHotelRow.value] : []) : hotelRows.value))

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

// 在新页签打开飞书机器人单聊（Applink 协议,移动端唤起飞书 App）
function openFeishuBot() {
  const link = pairTargetBot.value?.applink
  if (!link) return
  window.open(link, '_blank')
}

function openFeishuApplink() {
  if (!pairCodeState.applink) return
  window.open(pairCodeState.applink, '_blank')
}

async function handleGenPairCode() {
  const targetBot = pairTargetBot.value
  if (!targetBot) {
    showToast('还没有可用的机器人，请联系管理员开通')
    return
  }
  const platform: 'wecom' | 'feishu' = targetBot.platform === 'feishu' ? 'feishu' : 'wecom'
  pairCodeLoading.value = true
  try {
    const res = await generateIdentityCode(targetBot.id, platform)
    pairCodeState.code = res.code
    pairCodeState.expireAt = res.expireAt
    pairCodeState.applink = res.applink || ''
    showToast(platform === 'feishu' ? '口令已生成，去飞书私聊发给机器人' : '口令已生成，去企微私聊发给机器人')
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

async function handleUnpairIdentity(it?: AibotIdentityInfo) {
  if (!it) return
  try {
    await showConfirmDialog({
      title: '解除单聊配对',
      message: `解除后${it.platform === 'feishu' ? '飞书' : '企微'}私聊机器人将无法查询名下门店，确认解除？`,
    })
  } catch {
    return
  }
  try {
    await deleteIdentity(it.id)
    showToast('已解除配对')
    pairCodeState.code = ''
    pairCodeState.expireAt = ''
    pairCodeState.applink = ''
    identityBotIndex.value = 0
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

    // 若为管理员，同时拉取已托管的飞书自建应用列表
    if (isAdmin.value) {
      const fsRes = await getFeishuApps().catch(() => ({ apps: [] }))
      adminFeishuApps.value = fsRes?.apps || []
    } else {
      adminFeishuApps.value = []
    }
  } catch (e: any) {
    showToast(e.message || '加载失败')
    bots.value = []
    hotelRows.value = []
    hasSharedBot.value = false
  } finally {
    loading.value = false
  }
}
// 飞书应用长连接状态文案（机器人卡显示用；缺失会在重渲染时 TypeError 中断整个组件更新）
function feishuConnText(fa: FeishuAppRow) {
  if (fa.status !== 'active') return '已停用'
  if (fa.connectionStatus === 'connected') return '已连接'
  if (fa.connectionStatus === 'reconnecting') return '重连中'
  if (fa.connectionStatus === 'connecting') return '连接中'
  return '未连接'
}

function openFeishuLink(fa: FeishuAppRow) {
  if (fa.applink) {
    window.open(fa.applink, '_blank')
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
  // 设值后由 radio-group @change 统一走保存；群未就绪时守卫会给出提示（不再静默）
  hotelAlertModeState.mode = 'both'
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

/* 页签化通知页（2026-10-17 拍板：私聊/群通知/机器人三页签） */
.notice-tabs {
  margin-top: 4px;
}
.notice-tabs :deep(.van-tabs__content) {
  padding-top: 10px;
}
/* 群通知多店：选中店的返回头 */
.hotel-config-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 10px;
  font-size: 14px;
  color: #222;
}
.pair-step-title {
  font-size: 12px;
  font-weight: 700;
  color: #666;
  margin: 12px 0 8px;
  padding-left: 4px;
}
.pair-bot-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pair-bot-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 1.5px solid #e5e5e5;
  border-radius: 10px;
  background: #fafafa;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.pair-bot-card.active {
  border-color: #2b5fbd;
  background: #eef4ff;
}
.pair-bot-card-main { flex: 1; min-width: 0; }
.pair-bot-card-name { font-size: 14px; font-weight: 600; color: #222; }
.pair-bot-card-desc { font-size: 11px; color: #999; margin-top: 3px; line-height: 1.5; }
.pair-bot-check { font-size: 16px; color: #2b5fbd; font-weight: 700; min-width: 18px; text-align: right; }
.pair-target-line {
  margin: 6px 0 10px;
  font-size: 12px;
  color: #555;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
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

.pair-code-hint {
  font-size: 11px;
  color: #ed6a0c;
  background: #fff7e8;
  border: 1px dashed #ffd591;
  border-radius: 6px;
  padding: 6px 8px;
  margin-top: 8px;
  text-align: left;
  line-height: 1.5;
}

.pair-code-hint strong {
  color: #d46b08;
}

.pair-code-actions {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin-top: 10px;
}

/* 平台切换 Tab (弹窗内) */
.platform-tabs-row {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
  background: #f2f3f5;
  padding: 3px;
  border-radius: 8px;
}

.platform-tab {
  flex: 1;
  text-align: center;
  padding: 8px 0;
  font-size: 13px;
  font-weight: 500;
  color: #646566;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
}

.platform-tab.active {
  background: #fff;
  color: #1989fa;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

/* 平台标签 (列表项中) */
.bot-platform-badge {
  display: inline-block;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 4px;
  border-radius: 3px;
  margin-right: 6px;
  vertical-align: 1px;
}

.bot-platform-badge.wecom {
  background: #e8f4ff;
  color: #1989fa;
  border: 1px solid #b3d8ff;
}

.bot-platform-badge.feishu {
  background: #eaf8f1;
  color: #07c160;
  border: 1px solid #b7ebd0;
}

.bot-dot.reconnecting {
  background: #ff976a;
}

.bot-sub-meta {
  font-size: 11px;
  color: #969799;
  margin-left: 6px;
}
</style>
