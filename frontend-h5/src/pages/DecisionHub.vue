<template>
  <div class="page">
    <!-- 顶部：当前主酒店信息条 + 切换主店弹层（全站统一范式） -->
    <div class="card decision-head-card">
      <div class="decision-head">
        <div class="head-title-wrap" @click="claimedHotels.length > 1 && (showPicker = true)">
          <div class="head-hotel-row">
            <span class="head-hotel-name">{{ currentHotel?.name || '决策中心' }}</span>
            <span v-if="claimedHotels.length > 1" class="switch-badge">切换主店 ▾</span>
          </div>
          <div class="decision-sub">今日收益行动流 · 竞对动态与调价对策 · 闭环落地</div>
        </div>
        <van-button size="small" plain round @click="openRuleModal">预警规则</van-button>
      </div>
    </div>

    <!-- 加载骨架 -->
    <div v-if="loading" class="card"><van-skeleton title :row="5" /></div>

    <!-- 未认领酒店引导 -->
    <div v-else-if="!claimedHotels.length" class="card">
      <div class="empty-guide">
        <div class="empty-icon">🎯</div>
        <div class="empty-title">先添加你的酒店</div>
        <div class="empty-desc">添加监控酒店后，系统将自动汇总竞对异动与收益调价建议。</div>
        <van-button type="primary" round to="/search">添加我的酒店</van-button>
      </div>
    </div>

    <!-- 主体：一体化收益决策行动流 -->
    <template v-else>
      <!-- 汇总指标栏 -->
      <div class="decision-summary-bar">
        <div class="sum-item urgent">
          <span class="num">{{ urgentGroups.length }}</span>
          <span class="label">紧急应对</span>
        </div>
        <div class="sum-item opportunity">
          <span class="num">{{ oppGroups.length }}</span>
          <span class="label">收益机会</span>
        </div>
        <div class="sum-item ai">
          <span class="num">{{ aiSummaryCard ? 1 : 0 }}</span>
          <span class="label">AI研判</span>
        </div>
      </div>

      <!-- 1. 紧急应对卡片（对手降价、价格倒挂等；同规则已聚合） -->
      <div v-if="urgentGroups.length" class="card-section">
        <div class="section-title-wrap">
          <span class="sec-dot red"></span>
          <span class="sec-title">紧急应对 · 竞对降价/价格倒挂</span>
          <span class="sec-badge">{{ urgentGroups.length }}</span>
        </div>

        <div v-for="g in urgentGroups" :key="g.key" class="action-card urgent">
          <div class="card-top">
            <span class="card-type-tag" :class="alertTypeBadge(g.latest).tone">{{ alertTypeBadge(g.latest).text }}</span>
            <span class="card-time">{{ groupTimeSummary(g) }}</span>
          </div>
          <div class="card-title">{{ g.latest.title }}</div>
          <div class="card-detail">{{ g.latest.detail }}</div>

          <div class="suggestion-box">
            <span class="sugg-icon">👉</span>
            <div class="sugg-content">
              <span class="sugg-label">建议动作：</span>
              <span class="sugg-text">{{ getActionText(g.latest, '跟进下调价格或调整对应房型策略，防止客流流失') }}</span>
            </div>
          </div>

          <!-- 同规则多次触发：可展开看每次明细 -->
          <div v-if="g.count > 1" class="group-expand-bar" @click="toggleGroup(g.key)">
            <span class="expand-text">共 {{ g.count }} 次触发</span>
            <span class="expand-caret">{{ expandedGroup === g.key ? '收起 ▴' : '查看明细 ▾' }}</span>
          </div>
          <div v-if="expandedGroup === g.key" class="group-detail-box">
            <div v-for="a in g.alerts" :key="a._id" class="group-detail-row">
              <span class="gd-time">{{ formatGroupTime(a.sentAt) }}</span>
              <span class="gd-text">{{ a.detail || a.title }}</span>
            </div>
          </div>

          <div class="card-actions">
            <van-button size="small" type="primary" :loading="operatingId === g.latest._id" @click="handleGroup(g, 'resolved', '已执行调价')">
              ✅ 已执行调价
            </van-button>
            <van-button size="small" plain :loading="operatingId === g.latest._id" @click="handleGroup(g, 'ignored', '暂不调价')">
              忽略
            </van-button>
          </div>
        </div>
      </div>

      <!-- 2. 收益机会卡片（对手售罄/满房溢出拦截；同规则已聚合） -->
      <div v-if="oppGroups.length" class="card-section">
        <div class="section-title-wrap">
          <span class="sec-dot green"></span>
          <span class="sec-title">收益机会 · 竞对售罄溢出拦截</span>
          <span class="sec-badge">{{ oppGroups.length }}</span>
        </div>

        <div v-for="g in oppGroups" :key="g.key" class="action-card opportunity">
          <div class="card-top">
            <span class="card-type-tag" :class="alertTypeBadge(g.latest).tone">{{ alertTypeBadge(g.latest).text }}</span>
            <span class="card-time">{{ groupTimeSummary(g) }}</span>
          </div>
          <div class="card-title">{{ g.latest.title }}</div>
          <div class="card-detail">{{ g.latest.detail }}</div>

          <div class="suggestion-box">
            <span class="sugg-icon">💰</span>
            <div class="sugg-content">
              <span class="sugg-label">建议动作：</span>
              <span class="sugg-text">{{ getActionText(g.latest, '竞对已满房，可适当上调对应房型价格或锁紧低价渠道，吃下高价溢出客户') }}</span>
            </div>
          </div>

          <div v-if="g.count > 1" class="group-expand-bar" @click="toggleGroup(g.key)">
            <span class="expand-text">共 {{ g.count }} 次触发</span>
            <span class="expand-caret">{{ expandedGroup === g.key ? '收起 ▴' : '查看明细 ▾' }}</span>
          </div>
          <div v-if="expandedGroup === g.key" class="group-detail-box">
            <div v-for="a in g.alerts" :key="a._id" class="group-detail-row">
              <span class="gd-time">{{ formatGroupTime(a.sentAt) }}</span>
              <span class="gd-text">{{ a.detail || a.title }}</span>
            </div>
          </div>

          <div class="card-actions">
            <van-button size="small" type="success" :loading="operatingId === g.latest._id" @click="handleGroup(g, 'resolved', '已提价拦截')">
              ✅ 已执行提价
            </van-button>
            <van-button size="small" plain :loading="operatingId === g.latest._id" @click="handleGroup(g, 'ignored', '保持当前价')">
              忽略
            </van-button>
          </div>
        </div>
      </div>

      <!-- 3. AI 收益研判卡片 -->
      <div v-if="aiSummaryCard" class="card-section">
        <div class="section-title-wrap">
          <span class="sec-dot blue"></span>
          <span class="sec-title">AI收益研判 · 竞对动态解读</span>
        </div>

        <div class="action-card ai" @click="goAiDetail">
          <div class="card-top">
            <span class="card-type-tag blue">{{ aiSummaryCard.levelText || 'AI 收益研判' }}</span>
            <span class="card-time">{{ aiSummaryCard.generatedAtText || '今日生成' }}</span>
          </div>
          <div class="card-title">{{ aiSummaryCard.headline }}</div>
          
          <div class="ai-body" v-if="aiSummaryCard.executionChecklist?.length">
            <div class="ai-action-item">
              <span class="ai-tag">策略建议</span>
              <span class="ai-text">{{ aiSummaryCard.executionChecklist[0].action || aiSummaryCard.executionChecklist[0].title }}</span>
            </div>
          </div>

          <div class="ai-footer">
            <div class="ai-pills">
              <span v-if="aiSummaryCard.directionText" class="pill">{{ aiSummaryCard.directionText }}</span>
              <span v-if="aiSummaryCard.inventoryText" class="pill">{{ aiSummaryCard.inventoryText }}</span>
            </div>
            <span class="detail-link">查看完整分析报告 &gt;</span>
          </div>
        </div>
      </div>

      <!-- 4. 当没有任何待决策事项时的完备态 -->
      <div v-if="!urgentGroups.length && !oppGroups.length && !aiSummaryCard" class="card empty-card">
        <div class="all-clear-icon">🎉</div>
        <div class="all-clear-title">今日暂无紧急调价事项</div>
        <div class="all-clear-sub">当前酒店价格竞争力与房态保持平稳，继续保持关注。</div>
      </div>

      <!-- 5. 规则与历史预警（底部折叠入口） -->
      <div class="footer-management-bar">
        <span class="foot-tip">预警与策略自动化由系统实时监测驱动</span>
        <div class="foot-btns">
          <van-button size="mini" plain @click="openRuleModal">管理预警规则</van-button>
          <van-button size="mini" plain to="/circle">去竞争圈比价</van-button>
        </div>
      </div>
    </template>

    <!-- 主酒店切换弹层：全站统一 P4 范式 -->
    <van-popup v-model:show="showPicker" position="bottom" round teleport="body" :style="{ maxHeight: '64%' }">
      <div class="hotel-picker">
        <div class="picker-head">
          <div class="picker-title">切换主酒店</div>
          <button class="picker-close" type="button" @click="showPicker = false">关闭</button>
        </div>
        <button
          v-for="hotel in claimedHotels"
          :key="hotel.hotelId"
          type="button"
          class="picker-row"
          :class="{ selected: String(hotel.hotelId) === currentHotelId }"
          @click="selectHotel(String(hotel.hotelId))"
        >
          <span class="picker-copy">
            <span class="picker-name">{{ hotel.name }}</span>
            <span v-if="hotel.city || hotel.brand" class="picker-meta">{{ [hotel.city, hotel.brand].filter(Boolean).join(' · ') }}</span>
          </span>
          <span v-if="String(hotel.hotelId) === currentHotelId" class="picker-check">✓</span>
        </button>
      </div>
    </van-popup>

    <!-- 预警规则管理弹窗 -->
    <van-popup v-model:show="showRulePopup" position="bottom" round :style="{ maxHeight: '75%' }">
      <div class="rule-popup-content">
        <div class="rule-popup-head">
          <span class="rule-popup-title">预警规则配置</span>
          <button class="picker-close" type="button" @click="showRulePopup = false">完成</button>
        </div>
        <div v-if="rulesLoading" style="padding: 20px;"><van-skeleton title :row="4" /></div>
        <div v-else class="rule-list">
          <div v-for="rule in rules" :key="rule._id" class="rule-item">
            <div class="rule-main">
              <div class="rule-name">{{ rule.name }}</div>
              <div class="rule-desc">{{ rule.metric }} · 阈值 {{ rule.threshold }}</div>
            </div>
            <van-switch v-model="rule.enabled" size="20" @change="toggleRule(rule)" />
          </div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'vant'
import { getMonitorList } from '../services/hotels'
import { getAlerts, updateAlertStatus, getAlertRules, updateAlertRule, markRead } from '../services/alerts'
import { groupAlerts, groupTimeSummary, formatGroupTime, alertTypeBadge, type AlertGroup } from '../utils/alertGrouping'
import { getAiAdviceOverview, getAiAdviceDetail } from '../services/aiAdvice'
import { currentHotelId as globalHotelId, setCurrentHotelId } from '../store/hotelContext'

const router = useRouter()
const loading = ref(true)
const operatingId = ref('')
const claimedHotels = ref<any[]>([])
const currentHotelId = ref(globalHotelId.value || '')
const showPicker = ref(false)
// 展开中的聚合卡片 key
const expandedGroup = ref('')

function toggleGroup(key: string) {
  expandedGroup.value = expandedGroup.value === key ? '' : key
}

// 聚合卡片专用时间摘要
function groupTimeSummaryText(g: AlertGroup) {
  return groupTimeSummary(g)
}

// 数据源：当前主酒店的预警与 AI 建议
const hotelAlerts = ref<any[]>([])
const aiDetail = ref<any>(null)

// 规则管理弹窗
const showRulePopup = ref(false)
const rulesLoading = ref(false)
const rules = ref<any[]>([])

const currentHotel = computed(() => {
  return claimedHotels.value.find((h) => String(h.hotelId) === currentHotelId.value) || claimedHotels.value[0] || null
})

// 1. 紧急应对类：对手降价、价格倒挂等（已按规则聚合，避免同一规则刷屏）
const urgentGroups = computed<AlertGroup[]>(() => {
  const list = hotelAlerts.value.filter(a => {
    return a.status === 'pending' && (
      a.basis?.metric === 'competitor_price_below_mine' ||
      a.severity === 'high' ||
      a.type === 'price_change'
    )
  })
  return groupAlerts(list)
})

// 2. 收益机会类：竞对售罄、满房溢出机会等（已聚合）
const oppGroups = computed<AlertGroup[]>(() => {
  const list = hotelAlerts.value.filter(a => {
    return a.status === 'pending' && (
      a.basis?.metric === 'competitor_soldout_chance' ||
      a.type === 'competitor_opportunity' ||
      a.type === 'sold_out'
    )
  })
  return groupAlerts(list)
})

// 保留原始条数统计（汇总栏展示“涉及预警条数”）
const urgentAlerts = computed(() => hotelAlerts.value.filter(a =>
  a.status === 'pending' && (
    a.basis?.metric === 'competitor_price_below_mine' ||
    a.severity === 'high' ||
    a.type === 'price_change'
  )
))
const oppAlerts = computed(() => hotelAlerts.value.filter(a =>
  a.status === 'pending' && (
    a.basis?.metric === 'competitor_soldout_chance' ||
    a.type === 'competitor_opportunity' ||
    a.type === 'sold_out'
  )
))

// 3. AI 收益建议卡片
const aiSummaryCard = computed(() => {
  if (!aiDetail.value?.overview) return null
  return aiDetail.value.overview
})

function formatTime(t: any) {
  if (!t) return ''
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return ''
  const now = Date.now()
  const diff = Math.max(1, Math.round((now - d.getTime()) / 60000))
  if (diff < 60) return `${diff}分钟前`
  if (diff < 1440) return `${Math.round(diff / 60)}小时前`
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

function getActionText(alert: any, fallback: string) {
  // 兼容 M4 对比类 basis 文案「低于你」口径
  if (alert?.basis?.metric === 'competitor_price_below_mine') {
    const comp = alert.basis.competitorName || '竞对'
    const room = alert.basis.roomName ? ` ${alert.basis.roomName}` : ''
    return `${comp}${room}价格低于你，建议跟进下调价格或调整对应房型策略，防止客流流失`
  }
  return alert.actionSuggestion || fallback
}

// 动作闭环：批量流转整组告警（同规则多次触发一次性处理）
async function handleGroup(group: AlertGroup, status: 'resolved' | 'ignored', note: string) {
  const ids = group.ids
  if (!ids.length) return
  operatingId.value = group.latest._id
  try {
    await Promise.all(ids.map(id => updateAlertStatus(id, status, note)))
    showToast(status === 'resolved' ? `已处理 ${ids.length} 条预警` : `已忽略 ${ids.length} 条预警`)
    // 从当前待办中移除整组
    const idSet = new Set(ids)
    hotelAlerts.value = hotelAlerts.value.filter(a => !idSet.has(String(a._id)))
    expandedGroup.value = ''
  } catch (err: any) {
    showToast(err.message || '操作失败')
  } finally {
    operatingId.value = ''
  }
}

// 单条流转（保留兼容）
async function handleAlert(alert: any, status: 'resolved' | 'ignored', note: string) {
  operatingId.value = alert._id
  try {
    await updateAlertStatus(alert._id, status, note)
    showToast(status === 'resolved' ? '已标记调价完成' : '已忽略该预警')
    // 从当前待办中移除
    hotelAlerts.value = hotelAlerts.value.filter(a => a._id !== alert._id)
  } catch (err: any) {
    showToast(err.message || '操作失败')
  } finally {
    operatingId.value = ''
  }
}

function selectHotel(hotelId: string) {
  if (currentHotelId.value === hotelId) {
    showPicker.value = false
    return
  }
  currentHotelId.value = hotelId
  setCurrentHotelId(hotelId)
  showPicker.value = false
  loadDecisionData(hotelId)
}

function goAiDetail() {
  if (!currentHotelId.value) return
  router.push(`/decision/ai/${encodeURIComponent(currentHotelId.value)}`)
}

async function openRuleModal() {
  showRulePopup.value = true
  rulesLoading.value = true
  try {
    rules.value = await getAlertRules()
  } catch {
    rules.value = []
  } finally {
    rulesLoading.value = false
  }
}

async function toggleRule(rule: any) {
  try {
    await updateAlertRule(rule._id, { enabled: rule.enabled })
    showToast(rule.enabled ? '规则已启用' : '规则已停用')
  } catch {
    rule.enabled = !rule.enabled
    showToast('更新规则失败')
  }
}

// 加载当前主酒店的一体化决策数据
async function loadDecisionData(hotelId: string) {
  if (!hotelId) return
  try {
    const [alertRes, aiRes] = await Promise.all([
      getAlerts({ hotelId, status: 'pending', limit: 30 }).catch(() => ({ alerts: [] })),
      getAiAdviceDetail(hotelId).catch(() => null)
    ])
    hotelAlerts.value = alertRes.alerts || []
    aiDetail.value = aiRes
    // P0-C：看过即已读 —— 把本店 pending 告警静默标为已读，让首页/我的「未读」数字可归零
    if (hotelAlerts.value.length) {
      markRead(hotelAlerts.value.map((a: any) => String(a._id))).catch(() => {})
    }
  } catch {
    hotelAlerts.value = []
    aiDetail.value = null
  }
}

// 监听跨页面主酒店联动
watch(globalHotelId, (newId) => {
  if (newId && newId !== currentHotelId.value) {
    currentHotelId.value = newId
    loadDecisionData(newId)
  }
})

onMounted(async () => {
  try {
    const monitors = await getMonitorList('active')
    claimedHotels.value = Array.isArray(monitors) ? monitors : []

    const validId = claimedHotels.value.some(h => String(h.hotelId) === globalHotelId.value)
      ? globalHotelId.value
      : (claimedHotels.value.length ? String(claimedHotels.value[0].hotelId) : '')

    currentHotelId.value = validId
    if (validId && validId !== globalHotelId.value) {
      setCurrentHotelId(validId)
    }

    if (currentHotelId.value) {
      await loadDecisionData(currentHotelId.value)
    }
  } catch {
    claimedHotels.value = []
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.decision-head-card { margin-bottom: 12px; }
.decision-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.head-title-wrap { display: grid; gap: 4px; min-width: 0; cursor: pointer; }
.head-hotel-row { display: flex; align-items: center; gap: 6px; }
.head-hotel-name { font-size: 17px; font-weight: 700; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
.switch-badge { font-size: 11px; color: var(--accent-primary); background: rgba(25, 137, 250, 0.08); padding: 1px 6px; border-radius: 4px; font-weight: 500; }
.decision-sub { font-size: 12px; color: var(--text-muted); }

/* 汇总指标栏 */
.decision-summary-bar {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}
.sum-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 6px;
  background: var(--surface-card, #ffffff);
  border-radius: 8px;
  border: 1px solid var(--surface-border, #f0f0f0);
}
.sum-item.urgent .num { color: #cf1322; }
.sum-item.opportunity .num { color: #389e0d; }
.sum-item.ai .num { color: #1989fa; }
.sum-item .num { font-size: 20px; font-weight: 700; line-height: 1.2; }
.sum-item .label { font-size: 11px; color: var(--text-muted); margin-top: 2px; }

/* 分组与卡片样式 */
.card-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
}
.section-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px;
}
.sec-dot { width: 6px; height: 6px; border-radius: 50%; }
.sec-dot.red { background: #cf1322; }
.sec-dot.green { background: #389e0d; }
.sec-dot.blue { background: #1989fa; }
.sec-title { font-size: 14px; font-weight: 700; color: var(--text-strong); }
.sec-badge { font-size: 11px; background: rgba(0,0,0,0.06); padding: 1px 6px; border-radius: 10px; color: var(--text-muted); }

.action-card {
  padding: 14px;
  background: var(--surface-card, #ffffff);
  border-radius: 10px;
  border: 1px solid var(--surface-border, #f0f0f0);
  box-shadow: 0 1px 3px rgba(0,0,0,0.02);
}
.action-card.urgent { border-left: 4px solid #ff4d4f; }
.action-card.opportunity { border-left: 4px solid #52c41a; }
.action-card.ai { border-left: 4px solid #1890ff; cursor: pointer; }

.card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.card-type-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
}
.card-type-tag.red { background: #fff1f0; color: #cf1322; }
.card-type-tag.orange { background: #fff7e6; color: #d46b08; }
.card-type-tag.green { background: #f6ffed; color: #389e0d; }
.card-type-tag.blue { background: #e6f7ff; color: #1890ff; }
.card-time { font-size: 11px; color: var(--text-muted); }

.card-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-strong);
  margin-bottom: 6px;
}
.card-detail {
  font-size: 13px;
  color: var(--text-muted);
  line-height: 1.5;
  margin-bottom: 10px;
}

/* 建议动作盒子 */
.suggestion-box {
  display: flex;
  gap: 6px;
  padding: 10px;
  background: #fafafa;
  border-radius: 6px;
  margin-bottom: 12px;
  border: 1px dashed #e8e8e8;
}
.sugg-icon { font-size: 14px; flex-shrink: 0; }
.sugg-content { font-size: 12px; line-height: 1.5; }
.sugg-label { font-weight: 700; color: var(--text-strong); }
.sugg-text { color: #262626; }

.card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

/* 聚合卡片：同规则多次触发的展开区 */
.group-expand-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 10px;
  padding: 6px 10px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.03);
  font-size: 12px;
  cursor: pointer;
}
.expand-text { color: var(--text-muted, #8c8c8c); }
.expand-caret { color: var(--accent-primary, #1989fa); font-weight: 600; }
.group-detail-box {
  margin-top: 6px;
  padding: 8px 10px;
  border-left: 3px solid rgba(25, 137, 250, 0.4);
  border-radius: 0 6px 6px 0;
  background: rgba(25, 137, 250, 0.04);
  max-height: 220px;
  overflow-y: auto;
}
.group-detail-row {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 12px;
  line-height: 1.5;
  padding: 4px 0;
  border-bottom: 1px dashed rgba(0, 0, 0, 0.06);
}
.group-detail-row:last-child { border-bottom: none; }
.gd-time {
  flex-shrink: 0;
  width: 62px;
  color: var(--text-muted, #8c8c8c);
  font-size: 11px;
}
.gd-text { flex: 1; min-width: 0; color: var(--text-strong, #262626); }

/* AI 卡片样式 */
.ai-body { margin-bottom: 10px; }
.ai-action-item {
  display: flex;
  gap: 6px;
  font-size: 12px;
  line-height: 1.5;
}
.ai-tag {
  background: #e6f7ff;
  color: #1890ff;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 11px;
  flex-shrink: 0;
}
.ai-text { color: #262626; }
.ai-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 8px;
  border-top: 1px solid #f0f0f0;
}
.ai-pills { display: flex; gap: 6px; }
.pill {
  font-size: 11px;
  color: var(--text-muted);
  background: #f5f5f5;
  padding: 1px 6px;
  border-radius: 4px;
}
.detail-link { font-size: 12px; color: var(--accent-primary); }

/* 全部清除完备态 */
.empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 30px 16px;
  text-align: center;
  background: var(--surface-card, #ffffff);
  border-radius: 10px;
  margin-bottom: 16px;
}
.all-clear-icon { font-size: 36px; margin-bottom: 8px; }
.all-clear-title { font-size: 16px; font-weight: 700; color: var(--text-strong); margin-bottom: 4px; }
.all-clear-sub { font-size: 12px; color: var(--text-muted); }

/* 底部操作与管理 */
.footer-management-bar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 16px 0;
  border-top: 1px dashed var(--surface-border);
}
.foot-tip { font-size: 11px; color: var(--text-muted); }
.foot-btns { display: flex; gap: 8px; }

/* 弹层 */
.hotel-picker { padding: 8px 16px calc(18px + env(safe-area-inset-bottom)); overflow-y: auto; }
.picker-head, .rule-popup-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0 12px;
  border-bottom: 1px solid var(--surface-border, #f0f0f0);
}
.picker-title, .rule-popup-title { color: var(--text-strong); font-size: 16px; font-weight: 700; }
.picker-close { padding: 6px; border: 0; background: transparent; color: var(--accent-primary); font-size: 14px; }
.picker-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 10px;
  margin: 6px 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--surface-card, #ffffff);
  text-align: left;
}
.picker-row.selected { background: rgba(25, 137, 250, 0.08); }
.picker-copy { display: grid; gap: 4px; min-width: 0; }
.picker-name { color: var(--text-strong); font-size: 14px; font-weight: 700; }
.picker-meta { color: var(--text-muted); font-size: 12px; }
.picker-check { color: var(--accent-primary); font-size: 18px; }

/* 规则列表 */
.rule-popup-content { padding: 12px 16px; }
.rule-list { display: flex; flex-direction: column; gap: 12px; padding: 12px 0; }
.rule-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #f5f5f5;
}
.rule-name { font-size: 14px; font-weight: 600; color: var(--text-strong); }
.rule-desc { font-size: 12px; color: var(--text-muted); margin-top: 2px; }
</style>
