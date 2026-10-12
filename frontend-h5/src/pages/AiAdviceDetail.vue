<script setup lang="ts">
// AI 建议详情页（v2 M4）：承接原 AnalyticsDetail 的看建议习惯，修复 M1 遗留的 goAiDetail 死链
// 结构：酒店卡 → 竞对动态解读区（compareSignals 文案化）→ AI 建议（summary/趋势/库存/动作）→ 反馈
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getAiAdviceDetail, saveAiAdviceFeedback } from '../services/aiAdvice'
import { showToast } from 'vant'

const route = useRoute()
const router = useRouter()
const loading = ref(true)
const refreshing = ref(false)
const feedbacking = ref(false)
const data = ref<any>(null)
const myFeedback = ref<string>('')

let requestSeqCounter = 0

const hotelId = computed(() => String(route.params.hotelId || ''))

async function load(refresh = false) {
  if (!hotelId.value) return
  const requestSeq = ++requestSeqCounter
  if (refresh) refreshing.value = true
  try {
    const res = await getAiAdviceDetail(hotelId.value, refresh)
    if (requestSeq !== requestSeqCounter) return
    data.value = res
    myFeedback.value = res?.feedback?.mine?.feedback || ''
  } catch (e: any) {
    if (requestSeq !== requestSeqCounter) return
    showToast(e?.message || 'AI 建议加载失败')
  } finally {
    if (requestSeq === requestSeqCounter) {
      loading.value = false
      refreshing.value = false
    }
  }
}

onMounted(() => load(false))

// 竞对动态解读区：compareSignals 文案化（后端 rangeAdvice.actionData.reasonSignals + summary 携带）
const compareInsight = computed(() => {
  const advice = data.value?.advice || data.value?.rangeAdvice || null
  if (!advice) return null
  const reasons = advice?.actionData?.reasonSignals || []
  const hasCompare = reasons.some((r: string) => String(r).startsWith('compare'))
  if (!hasCompare && !String(advice?.summary || '').includes('竞对')) return null
  return {
    summary: advice?.summary || '',
    action: advice?.action || '',
    directionText: advice?.directionText || advice?.actionData?.direction || '',
    reasons,
  }
})

// B4：AI 月度配额升级提示（B2.3 llmMeta.quota）——配额用尽时后端回退规则版建议，页面不报错、附升级引导
const quotaHint = computed(() => {
  const advice = data.value?.advice || data.value?.rangeAdvice || null
  const quota = advice?.llmMeta?.quota
  if (!quota || quota.exhausted !== true) return ''
  return String(quota.message || '本月 AI 研判次数已用完，升级专业版可解锁更多次数')
})

const sections = computed(() => data.value?.sections || data.value?.advice?.sections || null)

async function sendFeedback(kind: 'like' | 'dislike') {
  if (feedbacking.value) return
  feedbacking.value = true
  try {
    await saveAiAdviceFeedback(hotelId.value, { feedback: kind })
    myFeedback.value = kind
    showToast(kind === 'like' ? '已记录：建议有帮助' : '已记录：继续优化建议')
  } catch (e: any) {
    showToast(e?.message || '反馈失败')
  } finally {
    feedbacking.value = false
  }
}

function goBack() {
  if (window.history.length > 1) router.back()
  else router.push('/decision')
}
</script>

<template>
  <div class="page">
    <div class="nav-bar">
      <van-icon name="arrow-left" @click="goBack" />
      <span class="nav-title">AI 建议详情</span>
      <van-icon name="replay" :class="{ spinning: refreshing }" @click="load(true)" />
    </div>

    <div v-if="loading" class="card"><van-skeleton title :row="8" /></div>

    <template v-else-if="data">
      <!-- 酒店卡 -->
      <div class="card">
        <div class="hotel-head">
          <div class="hotel-name">{{ data.hotel?.hotelName || data.advice?.hotelName || '我的酒店' }}</div>
          <div class="hotel-meta">{{ data.advice?.scopeLabel || '近7天建议' }} · {{ data.advice?.generatedAtText || '刚刚生成' }}</div>
        </div>
        <div class="flag-row" v-if="data.advice">
          <span class="flag-pill">{{ data.advice.directionText || '观察' }}</span>
          <span class="flag-pill">{{ data.advice.inventoryText || '' }}</span>
          <span class="flag-pill">{{ data.advice.confidenceText || '' }}</span>
        </div>
      </div>

      <!-- B4：AI 月配额用尽提示（规则版建议照常展示） -->
      <div v-if="quotaHint" class="card quota-hint-card">
        <div class="quota-hint-text">⚠️ {{ quotaHint }}</div>
        <van-button size="small" plain round type="primary" @click="router.push('/orders')">去升级</van-button>
      </div>

      <!-- 竞对动态解读（深色卡） -->
      <div v-if="compareInsight" class="card insight-card">
        <div class="insight-title">🤖 竞对动态解读</div>
        <div class="insight-body">{{ compareInsight.summary }}</div>
        <div class="insight-action">{{ compareInsight.action }}</div>
      </div>

      <!-- AI 建议主体 -->
      <div class="card" v-if="data.advice">
        <div class="section-title">AI 建议</div>
        <div class="advice-row" v-if="data.advice.headline">
          <span class="row-label">结论</span>
          <span class="row-value">{{ data.advice.headline }}</span>
        </div>
        <div class="advice-row" v-if="data.advice.priceSignal">
          <span class="row-label">价格</span>
          <span class="row-value">{{ data.advice.priceSignal }}</span>
        </div>
        <div class="advice-row" v-if="data.advice.inventorySignal">
          <span class="row-label">库存</span>
          <span class="row-value">{{ data.advice.inventorySignal }}</span>
        </div>
        <div class="advice-row" v-if="data.advice.actionLine">
          <span class="row-label">动作</span>
          <span class="row-value strong">{{ data.advice.actionLine }}</span>
        </div>
      </div>

      <!-- 执行清单 -->
      <div class="card" v-if="data.advice?.executionChecklist?.length">
        <div class="section-title">今日执行清单</div>
        <div v-for="(item, i) in data.advice.executionChecklist" :key="i" class="checklist-item">
          <div class="cl-title">{{ item.title }}</div>
          <div class="cl-action">{{ item.action }}</div>
          <div class="cl-watch" v-if="item.watch">观察点：{{ item.watch }}</div>
        </div>
      </div>

      <!-- 风险提醒 -->
      <div class="card" v-if="data.advice?.risks?.length">
        <div class="section-title">风险提醒</div>
        <div v-for="(r, i) in data.advice.risks" :key="i" class="risk-item">{{ r }}</div>
      </div>

      <!-- 反馈 -->
      <div class="card feedback-card">
        <div class="section-title">这条建议有帮助吗？</div>
        <div class="fb-row">
          <van-button
            size="small"
            round
            :type="myFeedback === 'like' ? 'primary' : 'default'"
            :loading="feedbacking"
            @click="sendFeedback('like')"
          >👍 有用</van-button>
          <van-button
            size="small"
            round
            :type="myFeedback === 'dislike' ? 'primary' : 'default'"
            :loading="feedbacking"
            @click="sendFeedback('dislike')"
          >👎 需改进</van-button>
        </div>
        <div class="fb-note">反馈会用于优化后续建议的信号权重</div>
      </div>
    </template>

    <div v-else class="card">
      <van-empty description="未找到该酒店的 AI 建议" />
      <van-button block type="primary" style="margin-top:12px;" @click="router.push('/decision')">返回决策中心</van-button>
    </div>
  </div>
</template>

<style scoped>
.nav-bar { display: flex; justify-content: space-between; align-items: center; padding: 0 4px 12px; }
.nav-title { font-size: 16px; font-weight: 700; color: var(--text-strong); }
.spinning { animation: spin 0.8s linear infinite; }
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

.hotel-head { display: grid; gap: 4px; }
.hotel-name { font-size: 17px; font-weight: 700; color: var(--text-strong); }
.hotel-meta { font-size: 12px; color: var(--text-muted); }
.flag-row { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
.flag-pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--surface-border); color: var(--text-muted); }

.insight-card { background: linear-gradient(135deg, #1c2536 0%, #26324a 100%); color: #fff; }
.insight-title { font-size: 14px; font-weight: 700; }
.insight-body { font-size: 13px; line-height: 1.8; margin-top: 8px; color: rgba(255, 255, 255, 0.92); }
.insight-action { font-size: 12px; margin-top: 8px; color: #ffd591; line-height: 1.7; }

.section-title { font-size: 15px; font-weight: 700; color: var(--text-strong); margin-bottom: 8px; }

.quota-hint-card { display: flex; justify-content: space-between; align-items: center; gap: 10px; background: #fffbe6; border: 1px solid #ffe58f; }
.quota-hint-text { font-size: 12px; color: #d48806; line-height: 1.6; }
.advice-row { display: flex; gap: 10px; padding: 8px 0; border-bottom: 1px dashed var(--surface-border); font-size: 13px; }
.advice-row:last-child { border-bottom: none; }
.row-label { color: var(--text-muted); flex-shrink: 0; width: 34px; }
.row-value { color: var(--text-strong); line-height: 1.6; }
.row-value.strong { font-weight: 600; }

.checklist-item { padding: 8px 0; border-bottom: 1px dashed var(--surface-border); }
.checklist-item:last-child { border-bottom: none; }
.cl-title { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.cl-action { font-size: 12px; color: var(--text-muted); margin-top: 3px; line-height: 1.6; }
.cl-watch { font-size: 11px; color: #d46b08; margin-top: 3px; }

.risk-item { font-size: 12px; color: #cf1322; padding: 6px 0; line-height: 1.6; border-bottom: 1px dashed var(--surface-border); }
.risk-item:last-child { border-bottom: none; }

.fb-row { display: flex; gap: 10px; }
.fb-note { font-size: 11px; color: var(--text-muted); margin-top: 8px; }
</style>
