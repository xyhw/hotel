<template>
  <div class="page">
    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div>
          <div class="title">预警中心</div>
          <div class="alert-lead">先处理高风险，再补备注与结论，最后再回看 AI 和酒店详情。</div>
        </div>
        <div class="title-actions">
          <van-button size="small" plain @click="openRuleList">已添加规则</van-button>
          <van-button type="primary" size="small" @click="openCreate">添加规则</van-button>
        </div>
      </div>

      <div class="stats-bar">
        <div class="stat-item pending" @click="switchTab('pending')">
          <span class="stat-num">{{ tabCounts.pending }}</span>
          <span class="stat-label">待处理</span>
        </div>
        <div class="stat-item" @click="switchTab('resolved')">
          <span class="stat-num">{{ tabCounts.resolved }}</span>
          <span class="stat-label">已处理</span>
        </div>
        <div class="stat-item" @click="switchTab('ignored')">
          <span class="stat-num">{{ tabCounts.ignored }}</span>
          <span class="stat-label">已忽略</span>
        </div>
      </div>

      <div class="tab-row">
        <van-button round size="small" :type="tab==='pending' ? 'primary' : 'default'" @click="switchTab('pending')">待处理 {{ tabCounts.pending }}</van-button>
        <van-button round size="small" :type="tab==='resolved' ? 'primary' : 'default'" @click="switchTab('resolved')">已处理 {{ tabCounts.resolved }}</van-button>
        <van-button round size="small" :type="tab==='ignored' ? 'primary' : 'default'" @click="switchTab('ignored')">已忽略 {{ tabCounts.ignored }}</van-button>
      </div>

      <div v-if="tab==='pending' && list.length > 0" class="batch-row">
        <van-button size="small" plain type="danger" :loading="batchIgnoring" @click="doBatchIgnore">忽略已加载 {{ list.length }} 条</van-button>
      </div>

      <van-skeleton v-if="loading && list.length===0" title :row="4" />
      <van-empty v-else-if="!loading && list.length===0" description="暂无预警" />

      <van-list
        v-else
        v-model:loading="loadingMore"
        :finished="!hasMore"
        finished-text="已全部加载"
        @load="loadMoreAlerts"
      >
        <div class="alert-list">
          <div v-for="item in list" :key="item._id" :class="['alert-row', `severity-${item.severity}`]" @click="openPanel(item)">
            <div class="alert-main">
              <div class="alert-title-row">
                <div class="alert-title">{{ getAlertTitle(item) }}</div>
                <div style="display:flex;gap:6px;align-items:center;">
                  <van-tag :type="severityTag(item.severity)" size="small">{{ severityText(item.severity) }}</van-tag>
                  <van-tag plain size="small">{{ statusText(item.status) }}</van-tag>
                </div>
              </div>
              <div class="alert-sub">{{ getAlertSummary(item) }}</div>
              <div class="alert-meta">
                <span>规则：{{ formatRuleConditionText(item) }}</span>
                <span>触发：{{ formatTime(item.sentAt) }}</span>
                <span v-if="item.noteTag" class="meta-tag">{{ item.noteTag }}</span>
              </div>
            </div>
          </div>
        </div>
      </van-list>
    </div>

    <van-popup v-model:show="showHandlePopup" position="bottom" round :style="{ height: 'auto', maxHeight: '80%' }">
      <div class="handle-wrap">
        <div class="handle-title">预警事件处理</div>

        <div v-if="selectedAlert" class="handle-card">
          <div class="h-name">{{ getAlertTitle(selectedAlert) }}</div>
          <div class="h-summary">{{ getAlertSummary(selectedAlert) }}</div>
          <div class="h-meta-list">
            <div class="h-meta-row"><span class="h-meta-label">规则</span><span>{{ formatRuleConditionText(selectedAlert) }}</span></div>
            <div class="h-meta-row"><span class="h-meta-label">触发时间</span><span>{{ formatTime(selectedAlert.sentAt) }}</span></div>
            <div class="h-meta-row"><span class="h-meta-label">事件时间</span><span>{{ formatEventRangeText(selectedAlert?.basis) }}</span></div>
          </div>
          <div v-if="selectedAlert?.detail" class="h-raw">系统判定：{{ selectedAlert.detail }}</div>
          <div v-if="selectedAlert?.actionSuggestion" class="detail-suggest">建议：{{ selectedAlert.actionSuggestion }}</div>
        </div>

        <div v-if="activeAction==='note'" class="sub-form">
          <div class="sub-title">记录处理结论</div>
          <div class="note-hint">先点击常用标签,再补一句备注/判断,方便 AI后续建议和复盘.</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <van-tag
              v-for="t in noteTags"
              :key="t"
              :type="noteTag===t ? 'primary' : 'default'"
              size="medium"
              @click="applyNoteTag(t)"
            >{{ t }}</van-tag>
          </div>
          <van-field v-model="noteText" type="textarea" placeholder="例如：节假日调价导致波动，先观察今晚转化；竞品压价，明早复核后决定是否跟价" rows="4" />
          <div class="sub-actions">
            <van-button block @click="activeAction=''">取消</van-button>
            <van-button block type="primary" :loading="handling" @click="submitNote">确认记录结论</van-button>
          </div>
        </div>

        <div v-else-if="activeAction==='ignore'" class="sub-form">
          <div class="sub-title">忽略原因</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            <van-tag
              v-for="r in ignoreReasons"
              :key="r"
              :type="ignoreReason===r ? 'danger' : 'default'"
              size="medium"
              @click="ignoreReason = ignoreReason===r ? '' : r"
            >{{ r }}</van-tag>
          </div>
          <van-field v-model="ignoreReason" placeholder="或自定义原因" />
          <div class="sub-actions">
            <van-button block @click="activeAction=''">取消</van-button>
            <van-button block type="danger" :loading="handling" @click="submitIgnore">确认忽略事件</van-button>
          </div>
        </div>

        <div v-else class="action-grid">
          <van-button block @click="goEventDetail">查看事件详情</van-button>
          <van-button block type="primary" @click="activeAction='note'">备注事件</van-button>
          <van-button block type="danger" plain @click="activeAction='ignore'">忽略事件</van-button>
        </div>
      </div>
    </van-popup>

    <van-popup v-model:show="showRulePopup" position="bottom" round :style="{ height: '78%' }">
      <div style="padding:16px; overflow:auto; height:100%; box-sizing:border-box;">
        <div style="font-size:16px; font-weight:600; margin-bottom:12px;">{{ editingRuleId ? '编辑规则' : '新增规则' }}</div>

        <van-field label="生效范围">
          <template #input>
            <van-radio-group v-model="ruleForm.scope" direction="horizontal">
              <van-radio name="global">全部监控酒店</van-radio>
              <van-radio name="hotel">单个酒店</van-radio>
            </van-radio-group>
          </template>
        </van-field>

        <van-field v-if="ruleForm.scope==='hotel'" label="选择酒店">
          <template #input>
            <select v-model="ruleForm.hotelId" class="plain-select">
              <option value="">请选择监控酒店</option>
              <option v-for="h in monitorOptions" :key="h.hotelId" :value="h.hotelId">
                {{ providerLabel(h.providerId) }} · {{ h.name || h.hotelName || h.hotelId }}
              </option>
            </select>
          </template>
        </van-field>

        <div class="rule-inline-card">
          <div class="section-title">规则条件</div>
          <div class="rule-inline-row">
            <select v-model="ruleForm.triggerKey" class="plain-select rule-trigger-select" @change="onTriggerChange" :title="currentTrigger.label">
              <option v-for="t in triggerOptions" :key="t.key" :value="t.key">{{ t.label }}</option>
            </select>
            <select v-if="availableOperatorOptions.length > 1" v-model="ruleForm.operator" class="plain-select rule-op-select" :title="availableOperatorOptions.find((op) => op.value === ruleForm.operator)?.label || ''">
              <option v-for="op in availableOperatorOptions" :key="op.value" :value="op.value">{{ op.label }}</option>
            </select>
            <div v-else class="rule-op-fixed">{{ availableOperatorOptions[0]?.label || '-' }}</div>
            <input v-model.number="ruleForm.threshold" class="plain-input rule-threshold-input" type="number" :placeholder="thresholdPlaceholder" :disabled="currentTrigger.fixedThreshold !== undefined" />
          </div>
          <div class="rule-inline-help">{{ thresholdLabel }}</div>
        </div>

        <van-field label="预警等级">
          <template #input>
            <select v-model="ruleForm.severity" class="plain-select">
              <option v-for="lv in severityOptions" :key="lv.value" :value="lv.value">{{ lv.label }}</option>
            </select>
          </template>
        </van-field>

        <van-field v-model="ruleForm.name" label="规则名称（可选）" placeholder="留空则自动生成" />
        <div class="rule-name-hint">默认名称：{{ generatedRuleName }}</div>
        <div class="rule-preview">{{ rulePreviewText }}</div>

        <div style="display:flex; gap:10px; margin-top:16px;">
          <van-button block @click="showRulePopup=false">取消</van-button>
          <van-button block type="primary" :loading="savingRule" @click="saveRule">{{ editingRuleId ? '保存修改' : '保存规则' }}</van-button>
        </div>
      </div>
    </van-popup>

    <van-popup v-model:show="showRuleListPopup" position="bottom" round :style="{ height: '72%' }">
      <div style="padding:16px; overflow:auto; height:100%; box-sizing:border-box;">
        <div style="font-size:16px; font-weight:600; margin-bottom:12px;">已添加规则</div>
        <van-skeleton v-if="loadingRules" title :row="4" />
        <van-empty v-else-if="customRules.length===0" description="还没有自定义规则" />
        <div v-else class="rule-list">
          <div v-for="rule in customRules" :key="rule._id" class="rule-row">
            <div class="rule-row-main">
              <div class="rule-row-title-wrap">
                <div class="rule-row-title">{{ rule.name }}</div>
                <van-tag v-if="isDefaultRule(rule)" plain type="primary" size="small">默认</van-tag>
              </div>
              <div class="rule-row-sub">{{ formatRuleSummary(rule) }}</div>
              <div class="rule-row-meta">
                <span>{{ rule.scope === 'hotel' ? '单酒店' : '全部酒店' }}</span>
                <span>{{ severityText(rule.severity) }}级</span>
                <span>{{ rule.enabled ? '已启用' : '已停用' }}</span>
              </div>
            </div>
            <div class="rule-row-actions">
              <van-button size="small" plain @click="editRule(rule)">编辑</van-button>
              <van-button size="small" plain type="danger" :loading="deletingRuleId===rule._id" @click="removeRule(rule)">删除</van-button>
            </div>
          </div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { showToast } from 'vant'
import { useRouter } from 'vue-router'
import { getMonitorList } from '../services/hotels'
import {
  createAlertRule,
  deleteAlertRule,
  getAlertRules,
  getAlerts,
  ignoreAlert,
  ignoreAlertsBatch,
  noteAlert,
  updateAlertRule,
} from '../services/alerts'

const router = useRouter()
const ALERTS_CONTEXT_KEY = 'hotelradar-alerts-context'

const list = ref<any[]>([])
const loading = ref(false)
const loadingMore = ref(false)
const handling = ref(false)
const batchIgnoring = ref(false)
const hasMore = ref(false)
const page = ref(1)
const pageSize = 12
const tab = ref<'pending' | 'resolved' | 'ignored'>('pending')
const tabCounts = ref({ pending: 0, resolved: 0, ignored: 0 })

const showRulePopup = ref(false)
const savingRule = ref(false)
const loadingRules = ref(false)
const showRuleListPopup = ref(false)
const monitorOptions = ref<any[]>([])
const rules = ref<any[]>([])
const editingRuleId = ref('')
const deletingRuleId = ref('')

const providerLabel = (providerId?: string) => (providerId === 'huazhu' ? '华住' : '锦江')

const showHandlePopup = ref(false)
const selectedAlert = ref<any>(null)
const noteText = ref('')
const noteTag = ref('')
const ignoreReason = ref('')
const activeAction = ref<'note' | 'ignore' | ''>('')

const noteTags = ['重点关注', '持续观察', '已调价', '调价观察', '竞品压价', '库存吃紧', '转化偏低', '节假日策略', '活动引流', '疑似误报']
const ignoreReasons = ['重复预警', '误报', '暂不处理', '无实际影响']

const triggerOptions = [
  { key: 'price_drop_pct', label: '价格下降超过 x%', metric: 'price_change_pct', defaultOperator: 'lte', operators: ['lte', 'lt'], thresholdLabel: '下降幅度(%)', thresholdPlaceholder: '例如 10（表示下降超过10%）' },
  { key: 'price_rise_pct', label: '价格上涨超过 x%', metric: 'price_change_pct', defaultOperator: 'gte', operators: ['gte', 'gt'], thresholdLabel: '上涨幅度(%)', thresholdPlaceholder: '例如 15' },
  { key: 'sold_out_rate_high', label: '售罄率达到 x%', metric: 'sold_out_rate', defaultOperator: 'gte', operators: ['gte', 'gt'], thresholdLabel: '售罄率(%)', thresholdPlaceholder: '例如 90' },
  { key: 'stock_low', label: '最少库存小于等于 x 间', metric: 'min_stock', defaultOperator: 'lte', operators: ['lte', 'lt'], thresholdLabel: '库存阈值(间)', thresholdPlaceholder: '例如 2' },
  { key: 'low_stock_room_count', label: '库存紧张房型数达到 x 个', metric: 'low_stock_count', defaultOperator: 'gte', operators: ['gte', 'gt'], thresholdLabel: '房型数量', thresholdPlaceholder: '例如 3' },
  { key: 'weekend_surge', label: '周末涨幅超过 x%', metric: 'weekend_surge_pct', defaultOperator: 'gte', operators: ['gte', 'gt'], thresholdLabel: '周末涨幅(%)', thresholdPlaceholder: '例如 12' },
  { key: 'soldout_3d', label: '连续3天高售罄', metric: 'consecutive_soldout_3d', defaultOperator: 'eq', operators: ['eq'], fixedThreshold: 1, thresholdLabel: '固定值', thresholdPlaceholder: '固定为1（触发）' },
]

const opLabelMap: Record<string, string> = {
  gt: '大于',
  gte: '大于等于',
  lt: '小于',
  lte: '小于等于',
  eq: '等于',
}

const severityOptions = [
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
]

const defaultRuleForm = () => ({
  name: '',
  scope: 'global',
  hotelId: '',
  triggerKey: 'price_rise_pct',
  metric: 'price_change_pct',
  operator: 'gte',
  threshold: 5,
  severity: 'medium',
  enabled: true,
})

const ruleForm = reactive<any>(defaultRuleForm())

const currentTrigger = computed(() => triggerOptions.find(t => t.key === ruleForm.triggerKey) || triggerOptions[0])

const availableOperatorOptions = computed(() => {
  return (currentTrigger.value.operators || ['gte']).map((key: string) => ({
    value: key,
    label: opLabelMap[key] || key,
  }))
})

const thresholdLabel = computed(() => currentTrigger.value.thresholdLabel || '触发值')
const thresholdPlaceholder = computed(() => currentTrigger.value.thresholdPlaceholder || '请输入')

const getHotelOptionName = (hotelId: string) => {
  const row = monitorOptions.value.find((h) => h.hotelId === hotelId)
  if (!row) return hotelId || '指定酒店'
  const hotelName = row?.name || row?.hotelName || hotelId || '指定酒店'
  return `${providerLabel(row?.providerId)} · ${hotelName}`
}

const generatedRuleName = computed(() => {
  const trigger = currentTrigger.value
  const scopeText = ruleForm.scope === 'hotel'
    ? getHotelOptionName(ruleForm.hotelId)
    : '全部酒店'
  const thresholdText = trigger.fixedThreshold !== undefined
    ? '触发'
    : `${ruleForm.threshold ?? ''}${/pct|rate/.test(trigger.metric) ? '%' : ''}`
  return `${scopeText}·${trigger.label.replace('x', thresholdText)}`
})

const rulePreviewText = computed(() => {
  const trigger = currentTrigger.value
  const scopeText = ruleForm.scope === 'hotel' ? `监控酒店【${getHotelOptionName(ruleForm.hotelId)}】` : '全部监控酒店'
  const operatorText = availableOperatorOptions.value.find((op) => op.value === ruleForm.operator)?.label || ''
  const thresholdText = trigger.fixedThreshold !== undefined
    ? '触发时'
    : `${operatorText}${ruleForm.threshold ?? '-'}${/pct|rate/.test(trigger.metric) ? '%' : ''}时`
  const severityTextValue = severityOptions.find((lv) => lv.value === ruleForm.severity)?.label || '中'
  return `当 ${scopeText} 的 ${metricTextMap[trigger.metric] || trigger.label} ${thresholdText}，标记为${severityTextValue}级预警。`
})

const onTriggerChange = () => {
  const t = currentTrigger.value
  ruleForm.metric = t.metric
  ruleForm.operator = t.defaultOperator
  if (t.fixedThreshold !== undefined) ruleForm.threshold = Number(t.fixedThreshold)
}

const customRules = computed(() => rules.value.filter((rule) => !rule.isSystem))

const isDefaultRule = (rule: any) => String(rule?.name || '').trim() === '默认规则'

const metricTextMap: Record<string, string> = {
  min_price: '最低价',
  price_change_pct: '价格变动幅度',
  sold_out_rate: '售罄率',
  min_stock: '最少库存',
  low_stock_count: '库存紧张房型数',
  consecutive_soldout_3d: '连续 3 天高售罄',
  weekend_surge_pct: '周末涨幅',
}

const basisLabelMap: Record<string, string> = {
  metric: '触发指标',
  value: '当前值',
  operator: '判断条件',
  threshold: '阈值',
  thresholdMax: '阈值上限',
  eventDate: '事件日期',
  eventSlot: '采集时间点',
  eventScope: '查看范围',
}

const scopeTextMap: Record<string, string> = {
  today: '今天',
  yesterday: '昨天',
  '7d': '近7天',
  future7d: '未来7天',
}

const basisKeyOrder = ['metric', 'value', 'operator', 'threshold', 'thresholdMax', 'eventDate', 'eventSlot', 'eventScope']

const toDisplayNumber = (n: any) => {
  const num = Number(n)
  if (Number.isNaN(num)) return String(n ?? '-')
  if (Math.abs(num) >= 100 || Number.isInteger(num)) return String(num)
  return String(Math.round(num * 100) / 100)
}

const formatBasisValue = (key: string, value: any, basis: any) => {
  if (value === null || value === undefined || value === '') return '-'
  const metric = String(basis?.metric || '')
  const isRateMetric = /pct|rate/.test(metric)

  if (key === 'metric') return metricTextMap[String(value)] || String(value)
  if (key === 'operator') return opLabelMap[String(value)] || String(value)
  if (key === 'eventScope') return scopeTextMap[String(value)] || String(value)
  if (key === 'eventSlot') return formatTime(String(value))
  if (key === 'value' || key === 'threshold' || key === 'thresholdMax') {
    if (metric === 'consecutive_soldout_3d') return Number(value) === 1 ? '触发' : String(value)
    return isRateMetric ? `${toDisplayNumber(value)}%` : toDisplayNumber(value)
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

const basisRows = computed(() => {
  const basis = selectedAlert.value?.basis
  if (!basis || typeof basis !== 'object') return []
  return basisKeyOrder
    .filter((key) => basis[key] !== null && basis[key] !== undefined && basis[key] !== '')
    .map((key) => ({
      key,
      label: basisLabelMap[key] || key,
      value: formatBasisValue(key, basis[key], basis),
    }))
})

const severityText = (s: string) => ({ low: '低', medium: '中', high: '高' }[s] || '中')
const severityTag = (s: string) => ({ low: 'primary', medium: 'warning', high: 'danger' }[s] || 'warning')
const statusText = (s: string) => ({ pending: '待处理', processing: '处理中', resolved: '已处理', ignored: '已忽略' }[s] || s || '-')

const opSymbolMap: Record<string, string> = {
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  eq: '=',
}

const getAlertTitle = (item: any) => {
  const hotel = item?.hotelName || '监控酒店'
  const rule = item?.ruleName || '预警规则'
  return `${hotel} · ${rule}`
}

const getAlertSummary = (item: any) => {
  const basis = item?.basis || {}
  const metric = String(basis.metric || '')
  const valueText = formatBasisValue('value', basis.value, basis)
  const roomName = String(basis.roomName || '').trim()
  const roomPrefix = roomName ? `${roomName}` : ''

  if (metric === 'price_change_pct') {
    const prev = Number(basis.previousValue || 0)
    const curr = Number(basis.currentValue || 0)
    if (prev > 0 && curr > 0 && valueText !== '-') {
      return `${roomPrefix || '价格'}从 ${prev} 变动到 ${curr}，价格变动幅度达到 ${valueText}。`
    }
    if (valueText !== '-') {
      return `${roomPrefix || '价格'}变动幅度为 ${valueText}。`
    }
  }

  if (metric === 'sold_out_rate' && valueText !== '-') {
    return `当前售罄率为 ${valueText}。`
  }
  if (metric === 'min_stock' && valueText !== '-') {
    return `当前最少库存为 ${valueText} 间。`
  }
  if (metric === 'low_stock_count' && valueText !== '-') {
    return `当前库存紧张房型数为 ${valueText} 个。`
  }
  if (metric === 'weekend_surge_pct' && valueText !== '-') {
    return `当前周末价格涨幅为 ${valueText}。`
  }
  if (metric === 'consecutive_soldout_3d') {
    return '当前已连续 3 天处于高售罄状态。'
  }

  const metricText = metricTextMap[metric] || ''
  if (metricText && valueText !== '-') {
    return `${metricText}为 ${valueText}。`
  }
  return '该预警已触发，点击可查看详情和处理结论。'
}

const formatRuleConditionText = (item: any) => {
  const basis = item?.basis || {}
  const metric = String(basis.metric || '')
  const metricText = metric === 'price_change_pct'
    ? '价格波动'
    : metric === 'sold_out_rate'
      ? '售罄率'
      : metric === 'min_stock'
        ? '最少库存'
        : metric === 'low_stock_count'
          ? '库存紧张房型数'
          : metric === 'weekend_surge_pct'
            ? '周末涨幅'
            : metric === 'consecutive_soldout_3d'
              ? '连续3天高售罄'
              : (metricTextMap[metric] || item?.ruleName || '规则')
  const op = opSymbolMap[String(basis.operator || '')] || String(basis.operator || '')
  const threshold = formatBasisValue('threshold', basis.threshold, basis)
  if (metric === 'consecutive_soldout_3d') return '连续3天高售罄'
  if (metricText && op && threshold !== '-') return `${metricText}${op}${threshold}`
  return item?.ruleName || '规则'
}

const formatTime = (v: string) => {
  if (!v) return '-'
  const d = new Date(v)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const formatEventRangeText = (basis: any) => {
  if (!basis || typeof basis !== 'object') return '暂无时间映射'
  const scope = String(basis.eventScope || '').trim()
  const slot = String(basis.eventSlot || '').trim()
  const date = String(basis.eventDate || '').trim()
  if (scope && (scope === 'today' || scope === 'yesterday') && slot) {
    return `时间点：${formatTime(slot)}`
  }
  if (date && slot) {
    return `时间点：${date} ${formatTime(slot)}`
  }
  if (date) {
    return `事件日期：${date}`
  }
  if (scope) {
    return `时间范围：${scopeTextMap[scope] || scope}`
  }
  return '暂无时间映射'
}

const loadAlerts = async (reset = true) => {
  if (reset) {
    loading.value = true
    page.value = 1
  } else {
    loadingMore.value = true
  }
  try {
    const res = await getAlerts({ status: tab.value, page: page.value, limit: pageSize })
    const rows = Array.isArray(res.alerts) ? res.alerts : []
    list.value = reset ? rows : [...list.value, ...rows]
    hasMore.value = Boolean(res.hasMore)
    tabCounts.value = {
      pending: Number(res.pendingCount || 0),
      resolved: Number(res.resolvedCount || 0),
      ignored: Number(res.ignoredCount || 0),
    }
    if (res.hasMore) page.value += 1
  } catch (e: any) {
    showToast(e.message || '加载预警失败')
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

const loadMoreAlerts = async () => {
  if (!hasMore.value || loading.value) {
    loadingMore.value = false
    return
  }
  await loadAlerts(false)
}

const switchTab = async (t: typeof tab.value) => {
  if (tab.value === t) return
  tab.value = t
  await loadAlerts(true)
}

const loadMonitors = async () => {
  try {
    const rows = await getMonitorList()
    monitorOptions.value = Array.isArray(rows) ? rows : []
  } catch {
    monitorOptions.value = []
  }
}

const buildTriggerKeyFromRule = (rule: any) => {
  const exact = triggerOptions.find((t) => t.metric === rule.metric && t.defaultOperator === rule.operator)
  if (exact) return exact.key
  const metricOnly = triggerOptions.find((t) => t.metric === rule.metric)
  return metricOnly?.key || triggerOptions[0].key
}

const loadRules = async () => {
  loadingRules.value = true
  try {
    const rows = await getAlertRules()
    rules.value = Array.isArray(rows) ? rows : []
  } catch (e: any) {
    showToast(e.message || '加载规则失败')
  } finally {
    loadingRules.value = false
  }
}

const openRuleList = async () => {
  await loadRules()
  showRuleListPopup.value = true
}

const openCreate = async () => {
  editingRuleId.value = ''
  Object.assign(ruleForm, defaultRuleForm())
  onTriggerChange()
  await loadMonitors()
  showRulePopup.value = true
}

const editRule = async (rule: any) => {
  editingRuleId.value = String(rule._id || '')
  await loadMonitors()
  Object.assign(ruleForm, {
    name: rule.name || '',
    scope: rule.scope || 'global',
    hotelId: rule.hotelId || '',
    triggerKey: buildTriggerKeyFromRule(rule),
    metric: rule.metric,
    operator: rule.operator,
    threshold: rule.threshold,
    severity: rule.severity || 'medium',
    enabled: rule.enabled !== false,
  })
  onTriggerChange()
  ruleForm.operator = rule.operator
  ruleForm.threshold = rule.threshold
  showRuleListPopup.value = false
  showRulePopup.value = true
}

const removeRule = async (rule: any) => {
  if (!rule?._id) return
  if (!window.confirm(`确认删除规则「${rule.name}」？`)) return
  deletingRuleId.value = String(rule._id)
  try {
    await deleteAlertRule(String(rule._id))
    showToast('规则已删除')
    await loadRules()
  } catch (e: any) {
    showToast(e.message || '删除失败')
  } finally {
    deletingRuleId.value = ''
  }
}

const saveRule = async () => {
  if (ruleForm.scope === 'hotel' && !ruleForm.hotelId?.trim()) return showToast('请选择一个监控酒店')

  savingRule.value = true
  try {
    const payload = {
      ...ruleForm,
      name: ruleForm.name?.trim() || generatedRuleName.value,
      threshold: Number(ruleForm.threshold || 0),
      cooldownMinutes: 60,
      notifyMode: 'immediate',
      actionSuggestion: '',
    }
    if (editingRuleId.value) {
      await updateAlertRule(editingRuleId.value, payload)
      showToast('规则已更新')
    } else {
      await createAlertRule(payload)
      showToast('规则已新增')
    }
    showRulePopup.value = false
    await loadRules()
  } catch (e: any) {
    showToast(e.message || '保存失败')
  } finally {
    savingRule.value = false
  }
}

const stripNoteTagPrefix = (text: string) => String(text || '').replace(/^\[[^\]]+\]\s*/, '')

const applyNoteTag = (tag: string) => {
  const nextTag = noteTag.value === tag ? '' : tag
  const plainText = stripNoteTagPrefix(noteText.value)
  noteTag.value = nextTag
  noteText.value = nextTag ? `[${nextTag}] ${plainText}`.trim() : plainText.trimStart()
}

const openPanel = (item: any) => {
  selectedAlert.value = item
  noteText.value = item?.handledNote || ''
  noteTag.value = item?.noteTag || ''
  if (noteTag.value && noteText.value && !noteText.value.startsWith(`[${noteTag.value}]`)) {
    noteText.value = `[${noteTag.value}] ${stripNoteTagPrefix(noteText.value)}`.trim()
  }
  ignoreReason.value = ''
  activeAction.value = ''
  showHandlePopup.value = true
}

const submitNote = async () => {
  if (!selectedAlert.value?._id) return
  handling.value = true
  try {
    await noteAlert(selectedAlert.value._id, { note: noteText.value, noteTag: noteTag.value })
    showToast('已备注')
    showHandlePopup.value = false
    if (selectedAlert.value?._id) {
      list.value = list.value.filter((x: any) => x._id !== selectedAlert.value._id)
      tabCounts.value.pending = Math.max(0, tabCounts.value.pending - 1)
      tabCounts.value.resolved += 1
    }
    await loadAlerts(true)
  } catch (e: any) {
    showToast(e.message || '操作失败')
  } finally {
    handling.value = false
  }
}

const submitIgnore = async () => {
  if (!selectedAlert.value?._id) return
  handling.value = true
  try {
    await ignoreAlert(selectedAlert.value._id, { reason: ignoreReason.value, note: '' })
    showToast('已忽略')
    showHandlePopup.value = false
    if (selectedAlert.value?._id) {
      list.value = list.value.filter((x: any) => x._id !== selectedAlert.value._id)
      tabCounts.value.pending = Math.max(0, tabCounts.value.pending - 1)
      tabCounts.value.ignored += 1
    }
    await loadAlerts(true)
  } catch (e: any) {
    showToast(e.message || '操作失败')
  } finally {
    handling.value = false
  }
}

const doBatchIgnore = async () => {
  batchIgnoring.value = true
  try {
    const ids = list.value.map((x: any) => x._id).filter(Boolean)
    await ignoreAlertsBatch(ids)
    showToast('已批量忽略')
    tabCounts.value.pending = Math.max(0, tabCounts.value.pending - list.value.length)
    tabCounts.value.ignored += list.value.length
    await loadAlerts(true)
  } catch (e: any) {
    showToast(e.message || '批量忽略失败')
  } finally {
    batchIgnoring.value = false
  }
}

const saveAlertsContext = () => {
  try {
    sessionStorage.setItem(ALERTS_CONTEXT_KEY, JSON.stringify({
      tab: tab.value,
      loadedPages: Math.max(1, page.value - 1),
      scrollY: window.scrollY || 0,
    }))
  } catch {}
}

const restoreAlertsContext = async () => {
  try {
    const raw = sessionStorage.getItem(ALERTS_CONTEXT_KEY)
    if (!raw) return false
    sessionStorage.removeItem(ALERTS_CONTEXT_KEY)
    const data = JSON.parse(raw || '{}')
    const savedTab = ['pending', 'resolved', 'ignored'].includes(String(data.tab)) ? String(data.tab) as typeof tab.value : 'pending'
    const loadedPages = Math.max(1, Number(data.loadedPages || 1))
    const scrollY = Math.max(0, Number(data.scrollY || 0))
    tab.value = savedTab
    for (let i = 1; i <= loadedPages; i += 1) {
      await loadAlerts(i === 1)
      if (!hasMore.value && i < loadedPages) break
    }
    await nextTick()
    window.scrollTo({ top: scrollY, behavior: 'auto' })
    return true
  } catch {
    return false
  }
}

const goEventDetail = () => {
  const hotelId = selectedAlert.value?.hotelId
  if (!hotelId) return showToast('该预警没有关联酒店')

  const basis = selectedAlert.value?.basis || {}
  const scope = ['today', 'yesterday', '7d', 'future7d'].includes(String(basis.eventScope))
    ? String(basis.eventScope)
    : 'today'
  const slot = String(basis.eventSlot || '').trim()
  const recordId = String(selectedAlert.value?.scrapeRecordId || '').trim()

  saveAlertsContext()
  showHandlePopup.value = false
  const query: Record<string, string> = { scope }
  if (recordId) query.recordId = recordId
  else if (slot) query.slot = slot
  router.push({ path: `/hotel/${hotelId}`, query })
}

const formatRuleSummary = (rule: any) => {
  const trigger = triggerOptions.find((t) => t.metric === rule.metric && t.defaultOperator === rule.operator)
  const triggerLabel = trigger?.label || metricTextMap[rule.metric] || rule.metric
  const thresholdText = trigger?.fixedThreshold !== undefined
    ? '触发'
    : `${rule.threshold}${/pct|rate/.test(String(rule.metric || '')) ? '%' : ''}`
  return `${rule.scope === 'hotel' ? getHotelOptionName(rule.hotelId) : '全部酒店'} · ${triggerLabel.replace('x', thresholdText)}`
}

onMounted(async () => {
  await loadMonitors()
  const restored = await restoreAlertsContext()
  if (!restored) await loadAlerts()
})
</script>

<style scoped>
.title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.title-actions { display: flex; align-items: center; gap: 8px; }
.alert-lead { margin-top: 4px; font-size: 12px; color: var(--text-muted); line-height: 1.6; }

/* 统计条 */
.stats-bar {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.stat-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 6px;
  background: #f7f8fa;
  border-radius: 10px;
  cursor: pointer;
  transition: background 0.2s;
}
.stat-item:active {
  opacity: 0.8;
}
.stat-item.pending {
  background: #fff2f0;
}
.stat-item.pending .stat-num {
  color: #cf1322;
}
.stat-num {
  font-size: 22px;
  font-weight: 700;
  color: #222;
}
.stat-label {
  font-size: 11px;
  color: #888;
  margin-top: 2px;
}

.tab-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.batch-row { margin-bottom: 10px; }

.alert-list { display: flex; flex-direction: column; gap: 8px; }
.alert-row {
  background: var(--surface-elevated);
  border: 1px solid var(--surface-border);
  border-radius: 16px;
  padding: 12px;
  box-shadow: var(--shadow-soft);
}
.alert-row.severity-high {
  border-color: rgba(161, 60, 45, 0.24);
  background: linear-gradient(180deg, rgba(255, 245, 242, 0.95), rgba(255, 255, 255, 0.92));
}
.alert-row.severity-medium {
  border-color: rgba(181, 107, 37, 0.22);
}
.alert-row.severity-low {
  border-color: rgba(22, 163, 74, 0.18);
}
.alert-title-row { display:flex; justify-content:space-between; align-items:center; gap:8px; }
.alert-title { font-size: 14px; font-weight: 600; color: var(--text-strong); }
.alert-sub { margin-top: 6px; color: var(--text-primary); font-size: 13px; line-height: 1.6; }
.alert-meta { margin-top: 8px; display:flex; gap:8px; flex-wrap:wrap; color: var(--text-muted); font-size:12px; }
.meta-tag { color: var(--accent-primary); }

.handle-wrap { padding: 14px; box-sizing: border-box; }
.handle-title { font-size:15px; font-weight:600; margin-bottom:8px; }
.handle-card { background:#f7f8fa; border-radius:10px; padding:9px; margin-bottom:8px; display:flex; flex-direction:column; gap:6px; }
.h-name { font-size:14px; font-weight:600; color:#222; }
.h-summary { font-size:13px; color:#444; line-height:1.5; }
.h-meta-list { display:flex; flex-direction:column; gap:3px; }
.h-meta-row { display:flex; justify-content:space-between; gap:8px; font-size:12px; color:#666; }
.h-meta-label { color:#999; white-space:nowrap; }
.h-raw { font-size:12px; color:#888; line-height:1.5; }

.action-grid { display:flex; flex-direction:column; gap:8px; }
.sub-form { display:flex; flex-direction:column; gap:8px; }
.sub-title { font-size:14px; font-weight:600; }
.sub-actions { display:flex; gap:8px; margin-top:8px; }

.detail-block { border:1px solid #f0f0f0; border-radius:8px; padding:8px; }
.detail-caption { font-size:12px; color:#666; margin-bottom:6px; }
.detail-row { display:flex; justify-content:space-between; gap:8px; font-size:12px; padding:4px 0; border-bottom:1px dashed #f2f2f2; }
.detail-row:last-child { border-bottom:none; }
.detail-label { color:#888; }
.detail-empty { color:#999; font-size:12px; }
.detail-suggest { color:#444; font-size:12px; background:#fafafa; border-radius:8px; padding:6px 8px; line-height:1.5; }
.note-hint { font-size:12px; color:#999; line-height:1.6; }

.section-title {
  font-size: 13px;
  color: #666;
  margin: 8px 2px;
}

.plain-select {
  width: 100%;
  height: 34px;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 0 10px;
  background: #fff;
  color: #333;
  min-width: 0;
  font-size: 12px;
}
.rule-inline-card { border:1px solid #f0f0f0; border-radius:10px; padding:10px; margin:8px 0 12px; }
.rule-inline-row { display:flex; gap:8px; align-items:center; }
.rule-trigger-select { flex: 1 1 auto; min-width: 0; }
.rule-op-select, .rule-op-fixed {
  flex: 0 0 92px;
  width: 92px;
  min-width: 92px;
  max-width: 92px;
}
.rule-threshold-input {
  flex: 0 0 64px;
  width: 64px;
  min-width: 64px;
  max-width: 64px;
  height: 34px;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 0 8px;
  box-sizing: border-box;
  text-align: center;
}
.rule-op-fixed {
  height: 34px;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:#f7f8fa;
  color:#666;
  font-size:12px;
}
.rule-inline-help, .rule-name-hint { font-size:12px; color:#999; margin-top:6px; }
.rule-preview { font-size:12px; color:#666; background:#f7f8fa; border-radius:8px; padding:8px 10px; margin-top:8px; line-height:1.6; }
.rule-list { display:flex; flex-direction:column; gap:10px; }
.rule-row { border:1px solid #f0f0f0; border-radius:10px; padding:10px; }
.rule-row-title { font-size:14px; font-weight:600; color:#222; }
.rule-row-sub { margin-top:6px; font-size:13px; color:#555; }
.rule-row-meta { margin-top:6px; display:flex; flex-wrap:wrap; gap:8px; font-size:12px; color:#999; }
.rule-row-actions { display:flex; gap:8px; margin-top:10px; }

@media (max-width: 680px) {
  .alert-overview-grid { grid-template-columns: 1fr; }
}
</style>
