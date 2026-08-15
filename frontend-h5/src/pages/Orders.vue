<template>
  <div class="page">
    <div class="card summary-card">
      <div class="title-row">
        <div>
          <div class="title">积分中心</div>
          <div class="sub">支付通道暂未接入，先走“充值申请 + 管理员确认到账”的方式。</div>
        </div>
        <van-button size="small" plain type="primary" :loading="loading" @click="load">刷新</van-button>
      </div>

      <van-skeleton v-if="loading && !ready" title :row="3" />
      <template v-else>
        <div class="balance-grid">
          <div class="stat-card">
            <div class="stat-label">总积分</div>
            <div class="stat-value">{{ account.totalBalance }}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">充值积分</div>
            <div class="stat-value">{{ account.paidBalance }}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">赠送积分</div>
            <div class="stat-value">{{ account.bonusBalance }}</div>
          </div>
        </div>

        <div class="current-plan">
          <div>当前套餐：{{ planText(profile.plan) }}</div>
          <div class="sub">{{ planExpiryText }}</div>
        </div>
      </template>
    </div>

    <div class="card">
      <van-tabs v-model:active="activeTab" animated line-width="28" color="#1989fa">
        <van-tab title="充值积分">
          <div class="tab-panel">
            <div class="section-title">发起充值申请</div>
            <div class="section-sub">提交后不会自动扣款，管理员确认线下到账后会手动给你充积分。</div>

            <div class="quick-amounts">
              <van-button
                v-for="value in rechargeOptions"
                :key="value"
                size="small"
                :type="rechargeForm.points === value ? 'primary' : 'default'"
                :plain="rechargeForm.points !== value"
                @click="rechargeForm.points = value"
              >
                {{ value }} 积分
              </van-button>
            </div>

            <div class="channel-group">
              <div class="field-label">充值通道</div>
              <div class="channel-list">
                <button
                  v-for="channel in rechargeChannels"
                  :key="channel.code"
                  type="button"
                  class="channel-card"
                  :class="{ active: rechargeForm.channel === channel.code, disabled: channel.requestEnabled === false }"
                  :disabled="channel.requestEnabled === false"
                  @click="selectRechargeChannel(channel.code)"
                >
                  <div class="channel-head">
                    <div class="channel-name">{{ channel.name }}</div>
                    <van-tag plain :type="channelTagType(channel.status)">{{ channel.statusText }}</van-tag>
                  </div>
                  <div class="channel-desc">{{ channel.description }}</div>
                  <div class="channel-flow">{{ channel.currentFlow }}</div>
                  <div v-if="channel.futureHint" class="channel-tip">{{ channel.futureHint }}</div>
                </button>
              </div>
              <div v-if="selectedRechargeChannel" class="channel-selected">
                {{ selectedRechargeChannel.submitLabel }}：{{ selectedRechargeChannel.currentFlow }}
              </div>
            </div>

            <van-field
              v-model="rechargeForm.note"
              label="备注"
              type="textarea"
              rows="2"
              maxlength="80"
              show-word-limit
              :placeholder="selectedRechargeChannel?.notePlaceholder || '可填写线下转账备注、联系人说明等'"
            />

            <div class="cta-row">
              <van-button type="primary" block :loading="requesting" @click="submitRechargeRequest">
                提交充值申请
              </van-button>
            </div>

            <div class="section-title" style="margin-top: 18px;">最近申请</div>
            <van-empty v-if="!loading && rechargeRequests.length === 0" description="暂无充值申请" />
            <div v-else class="request-list">
                <div v-for="item in rechargeRequests" :key="item.id" class="request-card">
                <div class="request-head">
                  <div class="request-title">{{ item.points || 0 }} 积分 · {{ item.channelName || rechargeChannelText(item.channel) }}</div>
                  <div class="request-no">{{ item.requestNo }}</div>
                </div>
                <div class="request-sub">{{ rechargeStatusText(item.status) }} · {{ formatTime(item.createdAt) }}</div>
                <div v-if="item.note" class="request-sub">备注：{{ item.note }}</div>
                <div v-if="item.adminNote" class="request-sub">处理说明：{{ item.adminNote }}</div>
                <div v-if="item.status === 'pending'" class="request-actions">
                  <van-button size="small" plain type="danger" @click="cancelRechargeRequest(item)">取消申请</van-button>
                </div>
              </div>
            </div>
          </div>
        </van-tab>

        <van-tab title="购买套餐">
          <div class="tab-panel">
            <div class="section-title">积分购买套餐</div>
            <div class="section-sub">统一用积分购买套餐，当前会优先消耗赠送积分。</div>

            <van-empty v-if="!loading && offers.length === 0" description="当前暂无可购买套餐" />
            <div v-else class="plan-list">
              <div v-for="offer in offers" :key="offer.code" class="plan-block">
                <div class="plan-head">
                  <div class="plan-name">{{ offer.name }}</div>
                  <div class="plan-price">{{ offer.creditCostMonthly }} 积分/月</div>
                </div>
                <div class="plan-desc">{{ offer.description || '购买后立即生效' }}</div>
                <div class="option-row">
                  <van-button
                    v-for="option in offer.options"
                    :key="`${offer.code}-${option.months}`"
                    size="small"
                    :type="account.totalBalance >= option.totalPoints ? 'primary' : 'default'"
                    :plain="account.totalBalance < option.totalPoints"
                    :disabled="buyingKey === `${offer.code}-${option.months}`"
                    @click="buyPlan(offer, option)"
                  >
                    {{ option.months }}个月 {{ option.totalPoints }}积分
                  </van-button>
                </div>
              </div>
            </div>
          </div>
        </van-tab>

        <van-tab title="积分流水">
          <div class="tab-panel">
            <van-empty v-if="!loading && ledgers.length === 0" description="暂无积分流水" />
            <van-cell-group v-else inset>
              <van-cell
                v-for="item in ledgers"
                :key="item.id"
                :title="ledgerTitle(item)"
                :label="ledgerLabel(item)"
                :value="`余额 ${item.totalBalanceAfter || 0}`"
              />
            </van-cell-group>
          </div>
        </van-tab>

        <van-tab title="积分订单">
          <div class="tab-panel">
            <van-empty v-if="!loading && orders.length === 0" description="暂无积分订单" />
            <van-cell-group v-else inset>
              <van-cell
                v-for="item in orders"
                :key="item.id"
                :title="`${planText(item.productCode)} · ${item.months || 1}个月`"
                :label="`${orderStatusText(item.status)} · ${formatTime(item.createdAt)}${item.activatedUntil ? ` · 到期 ${formatTime(item.activatedUntil)}` : ''}`"
                :value="`${item.pointsCost || 0}积分`"
              />
            </van-cell-group>
          </div>
        </van-tab>
      </van-tabs>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { showConfirmDialog, showToast } from 'vant'
import { ensureAuth } from '../services/auth'
import { cancelCreditRechargeRequest, createCreditRechargeRequest, getCreditOverview, purchasePlanWithCredits } from '../services/credits'

const activeTab = ref(0)
const loading = ref(false)
const ready = ref(false)
const requesting = ref(false)
const buyingKey = ref('')
const profile = ref<any>({})
const overview = ref<any>({
  account: {
    totalBalance: 0,
    paidBalance: 0,
    bonusBalance: 0,
  },
  planOffers: [],
  recentLedgers: [],
  recentOrders: [],
  recentRechargeRequests: [],
  rechargeOptions: [],
  rechargeChannels: [],
})
const rechargeForm = reactive({
  points: 100,
  channel: 'manual',
  note: '',
})

const account = computed(() => overview.value?.account || { totalBalance: 0, paidBalance: 0, bonusBalance: 0 })
const offers = computed(() => overview.value?.planOffers || [])
const ledgers = computed(() => overview.value?.recentLedgers || [])
const orders = computed(() => overview.value?.recentOrders || [])
const rechargeRequests = computed(() => overview.value?.recentRechargeRequests || [])
const rechargeChannels = computed(() => {
  const arr = Array.isArray(overview.value?.rechargeChannels) ? overview.value.rechargeChannels : []
  if (arr.length) return arr
  return [
    {
      code: 'manual',
      name: '人工确认',
      status: 'active',
      statusText: '当前可用',
      description: '提交申请后，由管理员核对线下到账并手动入账。',
      currentFlow: '不会自动扣款，请按约定方式完成转账后再提交申请。',
      futureHint: '',
      submitLabel: '提交充值申请',
      notePlaceholder: '可填写线下转账备注、联系人说明等',
      requestEnabled: true,
    },
  ]
})
const rechargeOptions = computed(() => {
  const arr = Array.isArray(overview.value?.rechargeOptions) ? overview.value.rechargeOptions : [100, 200, 500, 1000]
  return arr.length ? arr : [100, 200, 500, 1000]
})
const selectedRechargeChannel = computed(() => {
  return rechargeChannels.value.find((item: any) => item.code === rechargeForm.channel) || rechargeChannels.value[0] || null
})
const planExpiryText = computed(() => {
  if (profile.value?.plan === 'free') return '免费版无需到期时间'
  if (!profile.value?.planExpiry) return '当前套餐未设置到期时间'
  return `到期时间：${formatTime(profile.value.planExpiry)}`
})

function planText(plan: string) {
  return {
    free: '免费版',
    pro: '专业版',
    enterprise: '企业版',
    api: 'API版',
  }[plan] || plan || '套餐'
}

function orderStatusText(status: string) {
  return {
    pending: '待处理',
    paid: '已生效',
    refunded: '已退款',
    cancelled: '已取消',
  }[status] || status || '-'
}

function rechargeStatusText(status: string) {
  return {
    pending: '待管理员确认',
    approved: '已确认到账',
    rejected: '已拒绝',
    cancelled: '已取消',
  }[status] || status || '-'
}

function rechargeChannelText(channel: string) {
  return rechargeChannels.value.find((item: any) => item.code === channel)?.name || channel || '-'
}

function channelTagType(status: string) {
  return status === 'active' ? 'primary' : 'warning'
}

function selectRechargeChannel(code: string) {
  const matched = rechargeChannels.value.find((item: any) => item.code === code && item.requestEnabled !== false)
  if (!matched) return
  rechargeForm.channel = matched.code
}

function ensureRechargeChannelSelection() {
  const matched = rechargeChannels.value.find((item: any) => item.code === rechargeForm.channel && item.requestEnabled !== false)
  if (matched) return
  const fallback = rechargeChannels.value.find((item: any) => item.requestEnabled !== false)
  if (fallback) {
    rechargeForm.channel = fallback.code
  }
}

function ledgerReasonText(reason: string) {
  return {
    admin_recharge: '管理员充值',
    admin_bonus: '管理员赠送',
    plan_purchase: '套餐购买',
    credit_consume: '积分消费',
    recharge_request_approved: '充值申请到账',
  }[reason] || reason || '积分变动'
}

function formatTime(value: string) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function ledgerTitle(item: any) {
  const sign = item.direction === 'out' ? '-' : '+'
  return `${sign}${item.points || 0} 积分 · ${ledgerReasonText(item.reasonType)}`
}

function ledgerLabel(item: any) {
  const detail = [`${item.bucket || 'mixed'} 桶`, formatTime(item.createdAt)]
  if (item.note) detail.unshift(item.note)
  return detail.join(' · ')
}

async function load() {
  loading.value = true
  try {
    profile.value = await ensureAuth()
    overview.value = await getCreditOverview()
    if (!rechargeOptions.value.includes(rechargeForm.points)) {
      rechargeForm.points = Number(rechargeOptions.value[0] || 100)
    }
    ensureRechargeChannelSelection()
    ready.value = true
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

async function submitRechargeRequest() {
  const points = Number(rechargeForm.points || 0)
  if (!Number.isFinite(points) || points <= 0) {
    showToast('积分数量必须大于 0')
    return
  }
  if (!selectedRechargeChannel.value || selectedRechargeChannel.value.requestEnabled === false) {
    showToast('当前充值通道不可用')
    return
  }

  requesting.value = true
  try {
    const res = await createCreditRechargeRequest({
      points,
      channel: rechargeForm.channel,
      note: rechargeForm.note,
    })
    showToast(res?.message || '充值申请已提交')
    rechargeForm.note = ''
    overview.value = {
      ...overview.value,
      recentRechargeRequests: res?.recentRechargeRequests || overview.value.recentRechargeRequests || [],
    }
  } catch (e: any) {
    showToast(e.message || '提交失败')
  } finally {
    requesting.value = false
  }
}

async function cancelRechargeRequest(item: any) {
  if (!item?.id) return
  try {
    await showConfirmDialog({
      title: '取消申请',
      message: `确认取消 ${item.points || 0} 积分的充值申请？`,
    })
  } catch {
    return
  }

  try {
    const res = await cancelCreditRechargeRequest(item.id)
    showToast(res?.message || '已取消')
    overview.value = {
      ...overview.value,
      recentRechargeRequests: res?.recentRechargeRequests || overview.value.recentRechargeRequests || [],
    }
  } catch (e: any) {
    showToast(e.message || '取消失败')
  }
}

async function buyPlan(offer: any, option: any) {
  const key = `${offer.code}-${option.months}`
  if (account.value.totalBalance < Number(option.totalPoints || 0)) {
    showToast('积分不足，请先提交充值申请')
    activeTab.value = 0
    return
  }

  try {
    await showConfirmDialog({
      title: '确认购买',
      message: `将消耗 ${option.totalPoints} 积分购买 ${offer.name} ${option.months} 个月，确认继续？`,
    })
  } catch {
    return
  }

  buyingKey.value = key
  try {
    const res = await purchasePlanWithCredits(offer.code, option.months)
    showToast(res?.message || '已完成积分购买')
    await load()
    activeTab.value = 3
  } catch (e: any) {
    showToast(e.message || '购买失败')
  } finally {
    buyingKey.value = ''
  }
}

onMounted(load)
</script>

<style scoped>
.summary-card { margin-bottom: 12px; }
.title-row { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.sub { margin-top:4px; color:#888; font-size:12px; line-height:1.5; }
.balance-grid { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:10px; margin-top:14px; }
.stat-card { background:#f7f8fa; border-radius:10px; padding:12px; }
.stat-label { color:#888; font-size:12px; }
.stat-value { margin-top:6px; color:#222; font-size:22px; font-weight:700; }
.current-plan { margin-top:12px; font-size:13px; color:#333; line-height:1.6; }
.tab-panel { padding-top: 12px; }
.section-title { font-size: 14px; font-weight: 700; color: #222; }
.section-sub { margin-top: 4px; color: #888; font-size: 12px; line-height: 1.6; }
.quick-amounts { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0; }
.channel-group { margin: 12px 0; }
.field-label { margin-bottom: 8px; color:#666; font-size:12px; }
.channel-list { display:flex; flex-direction:column; gap:10px; }
.channel-card { width:100%; padding:12px; border:1px solid #e7e8eb; border-radius:12px; background:#fff; text-align:left; appearance:none; -webkit-appearance:none; }
.channel-card.active { border-color:#1989fa; background:#f2f8ff; box-shadow:0 0 0 1px rgba(25, 137, 250, 0.12); }
.channel-card.disabled { opacity:0.6; }
.channel-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.channel-name { font-size:13px; font-weight:700; color:#222; }
.channel-desc { margin-top:6px; color:#555; font-size:12px; line-height:1.5; }
.channel-flow { margin-top:6px; color:#1989fa; font-size:12px; line-height:1.5; }
.channel-tip { margin-top:6px; color:#888; font-size:12px; line-height:1.5; }
.channel-selected { margin-top:10px; padding:10px 12px; border-radius:10px; background:#f7f8fa; color:#555; font-size:12px; line-height:1.6; }
.cta-row { margin-top: 12px; }
.plan-list { display:flex; flex-direction:column; gap:12px; margin-top:12px; }
.plan-block { padding:12px; border:1px solid #eee; border-radius:12px; }
.plan-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.plan-name { font-size:14px; font-weight:700; color:#222; }
.plan-price { color:#1989fa; font-size:12px; font-weight:600; white-space:nowrap; }
.plan-desc { margin-top:4px; color:#888; font-size:12px; line-height:1.5; }
.option-row { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
.request-list { display:flex; flex-direction:column; gap:10px; margin-top:12px; }
.request-card { padding:12px; border:1px solid #eee; border-radius:12px; }
.request-head { display:flex; justify-content:space-between; align-items:flex-start; gap:8px; }
.request-title { font-size:13px; font-weight:700; color:#222; }
.request-no { font-size:11px; color:#999; word-break:break-all; text-align:right; }
.request-sub { margin-top:6px; font-size:12px; color:#666; line-height:1.5; }
.request-actions { margin-top:10px; }
</style>
