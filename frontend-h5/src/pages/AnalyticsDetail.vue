<template>
  <div class="page ai-detail-page">
    <div class="card hero-card" style="margin-bottom:12px;">
      <div class="top-line">
        <van-button size="small" plain @click="goBack">返回列表</van-button>
        <div class="hero-actions">
          <van-tag type="primary">{{ planLabel }}</van-tag>
        </div>
      </div>
      <div class="title">{{ advice.hotelName || 'AI建议详情' }}</div>
      <div class="hero-note">本次建议基于当前时间点前已采集到的缓存样本自动生成；如已补采或有新变化，建议再点“刷新建议”复查。</div>
    </div>

    <div class="card" v-if="loading">
      <van-skeleton title :row="8" />
    </div>

    <template v-else-if="advice.hotelName">
      <div class="card quick-tools-card" style="margin-bottom:10px;">
        <div class="quick-tools-row">
          <button class="quick-mini-tool primary" :disabled="refreshing" @click="rescrapeNow">
            <span class="quick-mini-title">补采</span>
            <span class="quick-mini-desc">补最新样本</span>
          </button>
          <button class="quick-mini-tool accent" :disabled="loading" @click="load(true)">
            <span class="quick-mini-title">刷新建议</span>
            <span class="quick-mini-desc">重拉当前建议</span>
          </button>
          <button class="quick-mini-tool" @click="goHotelDetail">
            <span class="quick-mini-title">原始详情</span>
            <span class="quick-mini-desc">查看底层明细</span>
          </button>
        </div>
      </div>

      <div class="card summary-card" style="margin-bottom:10px;">
        <div class="summary-head">
          <div>
            <div class="summary-title">{{ advice.headline }}</div>
            <div class="summary-meta">{{ advice.scopeLabel }} · {{ advice.generatedAtText }}</div>
          </div>
          <van-tag :type="tagType(advice.level)">{{ advice.levelText }}</van-tag>
        </div>
        <div class="summary-sub">{{ advice.actionLine }}</div>
        <div class="summary-bullets compact">
          <div class="summary-bullet"><span class="bullet-label">今日判断</span><span class="bullet-value">{{ advice.directionText }}</span></div>
          <div class="summary-bullet"><span class="bullet-label">库存状态</span><span class="bullet-value">{{ advice.inventoryText }}</span></div>
          <div class="summary-bullet"><span class="bullet-label">竞圈位置</span><span class="bullet-value">{{ advice.nearbyText }}</span></div>
        </div>
      </div>

      <div class="card" style="margin-bottom:12px;" v-if="topExecutionChecklist.length">
        <div class="section-title">今天先怎么做</div>
        <div class="exec-card" v-for="(item, idx) in topExecutionChecklist" :key="idx">
          <div class="exec-head">
            <div class="exec-title">{{ item.title }}</div>
            <van-tag size="small" :type="priorityType(item.priority)">{{ priorityText(item.priority) }}</van-tag>
          </div>
          <div class="exec-line"><span class="exec-label">动作</span><span class="exec-value">{{ item.action }}</span></div>
          <div class="exec-line"><span class="exec-label">观察</span><span class="exec-value">{{ item.watch }}</span></div>
          <div class="exec-line"><span class="exec-label">复查</span><span class="exec-value">{{ item.reviewAt }}</span></div>
        </div>
      </div>

      <div class="card" style="margin-bottom:10px;">
        <div class="section-title">重要提醒</div>
        <div v-if="topRisks.length" class="risk-list">
          <div class="risk-item" v-for="(item, idx) in topRisks" :key="idx">{{ item }}</div>
        </div>
        <van-empty v-else description="当前没有明显风险提醒" :image-size="56" />
      </div>


      <details class="detail-fold card" open style="margin-bottom:10px;">
        <summary class="fold-summary">建议依据 <span class="fold-tip">多写预警备注，后续建议会更准</span></summary>
        <div class="reason-list compact" style="margin-top:8px;">
          <div class="reason-item" v-for="(item, idx) in advice.sections?.basis || advice.reasons || []" :key="idx">{{ item }}</div>
        </div>
      </details>

      <details class="detail-fold card" style="margin-bottom:10px;">
        <summary class="fold-summary">未来 7 天经营日历</summary>
        <div style="margin-top:8px;">
        <div v-if="advice.sections?.futureCalendar?.length" class="calendar-table-wrap">
          <table class="calendar-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>均价</th>
                <th>可售</th>
                <th>售罄率</th>
                <th>建议</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="day in advice.sections.futureCalendar" :key="day.date">
                <td>{{ day.date }}</td>
                <td>¥{{ day.avgPrice ?? '-' }}</td>
                <td :class="stockCellClass(day.totalAvailableRooms)">{{ day.totalAvailableRooms ?? '-' }}</td>
                <td :class="soldOutCellClass(day.soldOutRate)">{{ day.soldOutRate ?? '-' }}%</td>
                <td>
                  <van-tag size="small" :type="day.riskLevel === 'high' ? 'danger' : day.riskLevel === 'medium' ? 'warning' : 'success'">
                    {{ day.actionHint }}
                  </van-tag>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <van-empty v-else description="暂无未来7天数据" :image-size="56" />
        </div>
      </details>

      <details class="detail-fold card" style="margin-bottom:12px;">
        <summary class="fold-summary">竞争圈怎么看</summary>
        <div style="margin-top:10px;">
        <div v-if="advice.nearbyRows?.length" class="nearby-table-wrap">
          <table class="nearby-table">
            <thead>
              <tr>
                <th>酒店</th>
                <th>最低价</th>
                <th>距离</th>
                <th>预估库存</th>
                <th>调价次数</th>
                <th>价格趋势</th>
                <th>样本完整度</th>
                <th>相对主酒店</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in advice.nearbyRows" :key="item.hotelId || item.name">
                <td>{{ item.name || item.hotelId }}</td>
                <td>¥{{ item.minPrice ?? '-' }}</td>
                <td>{{ item.distanceText || '-' }}</td>
                <td :class="stockCellClass(item.estimatedStock)">{{ item.estimatedStock ?? '-' }}</td>
                <td :class="adjustCountClass(item.priceAdjustCount)">{{ item.priceAdjustCount ?? '-' }}</td>
                <td :class="trendTextClass(item.priceTrendText)">{{ item.priceTrendText || '-' }}</td>
                <td :class="coverageTextClass(item.coverageText)">{{ item.coverageText || '-' }}</td>
                <td :class="compareTextClass(item.compareText)">{{ item.compareText || '-' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <van-empty v-else description="暂无竞争圈数据" :image-size="56" />
        <div class="nearby-conclusion">{{ advice.nearbyConclusion }}</div>
        </div>
      </details>

      <details class="detail-fold card" style="margin-bottom:12px;">
        <summary class="fold-summary">动作指令说明</summary>
        <div style="margin-top:10px;">
        <div class="action-card" v-for="(item, idx) in advice.sections?.actions || advice.actions || []" :key="idx">
          <div class="action-title">{{ item.title }}</div>
          <div class="action-desc">{{ item.desc }}</div>
        </div>
        </div>
      </details>

      <div class="card" style="margin-bottom:12px;">
        <div class="section-title">这条建议有用吗？</div>
        <div class="feedback-actions">
          <van-button size="small" :type="feedback.mine?.feedback === 'like' ? 'success' : 'default'" @click="submitFeedback('like')">👍 认可</van-button>
          <van-button size="small" :type="feedback.mine?.feedback === 'dislike' ? 'danger' : 'default'" @click="submitFeedback('dislike')">👎 不认可</van-button>
          <van-button size="small" plain @click="clearFeedback" :disabled="!feedback.mine">撤销</van-button>
        </div>
        <van-field
          v-model="feedbackNote"
          rows="2"
          autosize
          type="textarea"
          maxlength="300"
          show-word-limit
          placeholder="补一句原因，比如：这家酒店周末其实吃活动流量，AI 把它当商务客了。"
        />
        <div class="feedback-meta">
          <span>当前：{{ feedback.mine?.feedback === 'like' ? '你已认可' : feedback.mine?.feedback === 'dislike' ? '你标记为不认可' : '未反馈' }}</span>
          <span>你的反馈会帮助后续建议纠偏</span>
        </div>
      </div>

      <div class="card data-note-card" style="margin-bottom:12px;">
        <div class="mini-note">当前建议主要基于近7天采集、未来7天价格样本和竞争圈参考自动生成，适合作为经营判断辅助，不替代人工经验。</div>
        <div class="mini-note">缓存：{{ cacheMeta.hit ? '命中缓存' : '刚刚重新生成' }}</div>
        <div class="mini-note strong">以上所有建议均为AI自动生成,请以实际情况慎重考虑!</div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { ensureAuth } from '../services/auth'
import { clearAiAdviceFeedback, getAiAdviceDetail, saveAiAdviceFeedback } from '../services/aiAdvice'
import { triggerRefresh } from '../services/monitor'

const route = useRoute()
const router = useRouter()
const hotelId = computed(() => String(route.params.hotelId || ''))
const loading = ref(false)
const refreshing = ref(false)
const feedbackSaving = ref(false)
const feedbackNote = ref('')
const cacheMeta = reactive({ hit: false, scope: 'detail' })
const feedback = reactive<any>({ mine: null, summary: { like: 0, dislike: 0, total: 0 } })
const plan = reactive<any>({ code: 'free', label: '免费版' })
const advice = reactive<any>({
  hotelName: '',
  headline: '',
  actionLine: '',
  level: 'primary',
  levelText: '观察',
  scopeLabel: '近7天建议',
  generatedAtText: '-',
  priceSignal: '-',
  inventorySignal: '-',
  nearbySignal: '-',
  confidenceText: '-',
  reasons: [],
  actions: [],
  risks: [],
  executionChecklist: [],
  nearbyRows: [],
  nearbyConclusion: '',
  sections: { basis: [], actions: [], risks: [], weights: [], futureCalendar: [], executionChecklist: [], references: {} },
})

const planLabel = computed(() => String(plan.label || '免费版'))
const topExecutionChecklist = computed(() => {
  const arr = advice.executionChecklist || advice.sections?.executionChecklist || []
  return Array.isArray(arr) ? arr.slice(0, 2) : []
})
const topRisks = computed(() => {
  const arr = advice.sections?.risks || advice.risks || []
  return Array.isArray(arr) ? arr.slice(0, 2) : []
})

function tagType(level: string) {
  if (level === 'danger') return 'danger'
  if (level === 'warning') return 'warning'
  if (level === 'success') return 'success'
  return 'primary'
}

function priorityType(priority: string) {
  if (priority === 'high') return 'danger'
  if (priority === 'medium') return 'warning'
  return 'primary'
}

function priorityText(priority: string) {
  if (priority === 'high') return '优先'
  if (priority === 'medium') return '本轮做'
  return '顺手补'
}

function stockCellClass(value: any) {
  const n = Number(value)
  if (!Number.isFinite(n)) return ''
  if (n <= 4) return 'cell-danger'
  if (n <= 8) return 'cell-warning'
  return 'cell-ok'
}

function soldOutCellClass(value: any) {
  const n = Number(value)
  if (!Number.isFinite(n)) return ''
  if (n >= 80) return 'cell-danger'
  if (n >= 55) return 'cell-warning'
  return 'cell-ok'
}

function adjustCountClass(value: any) {
  const n = Number(value)
  if (!Number.isFinite(n)) return ''
  if (n >= 3) return 'cell-warning'
  return ''
}

function trendTextClass(text: string) {
  const v = String(text || '')
  if (v.includes('涨价')) return 'cell-warning'
  if (v.includes('降价')) return 'cell-danger'
  if (v.includes('平稳')) return 'cell-ok'
  return ''
}

function coverageTextClass(text: string) {
  const v = String(text || '')
  if (v.includes('较完整')) return 'cell-ok'
  if (v.includes('一般')) return 'cell-warning'
  if (v.includes('偏弱') || v.includes('暂无')) return 'cell-danger'
  return ''
}

function compareTextClass(text: string) {
  const v = String(text || '')
  if (v.includes('高于竞圈')) return 'cell-danger'
  if (v.includes('低于竞圈')) return 'cell-ok'
  return ''
}

async function load(force = false) {
  loading.value = true
  try {
    const res = await getAiAdviceDetail(hotelId.value, force)
    Object.assign(plan, res?.plan || {})
    Object.assign(cacheMeta, res?.cacheMeta || {})
    Object.assign(advice, res?.advice || {})
    Object.assign(feedback, res?.feedback || { mine: null, summary: { like: 0, dislike: 0, total: 0 } })
    feedbackNote.value = res?.feedback?.mine?.note || ''
    if (force) {
      showToast(cacheMeta.hit ? '已刷新，当前仍命中缓存' : '已刷新并重新拉取建议')
    }
  } catch (e: any) {
    showToast(e.message || 'AI建议详情加载失败')
  } finally {
    loading.value = false
  }
}

async function submitFeedback(kind: 'like' | 'dislike') {
  if (feedbackSaving.value) return
  feedbackSaving.value = true
  try {
    const res = await saveAiAdviceFeedback(hotelId.value, { feedback: kind, note: feedbackNote.value })
    Object.assign(feedback, res?.feedback || { mine: null, summary: { like: 0, dislike: 0, total: 0 } })
    showToast(kind === 'like' ? '已记录为认可' : '已记录为不认可')
  } catch (e: any) {
    showToast(e.message || '提交反馈失败')
  } finally {
    feedbackSaving.value = false
  }
}

async function clearFeedback() {
  if (!feedback.mine || feedbackSaving.value) return
  feedbackSaving.value = true
  try {
    const res = await clearAiAdviceFeedback(hotelId.value)
    Object.assign(feedback, res?.feedback || { mine: null, summary: { like: 0, dislike: 0, total: 0 } })
    feedbackNote.value = ''
    showToast('已撤销反馈')
  } catch (e: any) {
    showToast(e.message || '撤销反馈失败')
  } finally {
    feedbackSaving.value = false
  }
}

async function rescrapeNow() {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await triggerRefresh(hotelId.value)
    showToast('已触发补采，稍后可刷新建议')
  } catch (e: any) {
    showToast(e.message || '补采失败')
  } finally {
    refreshing.value = false
  }
}

function goHotelDetail() {
  router.push(`/hotel/${hotelId.value}`)
}

function goBack() {
  router.push('/analytics')
}

onMounted(async () => {
  try {
    await ensureAuth()
    await load(false)
  } catch (e: any) {
    showToast(e.message || '加载失败')
  }
})
</script>

<style scoped>
.ai-detail-page { padding-bottom: 70px; }
.hero-card { background: linear-gradient(180deg, #f7fbff 0%, #ffffff 100%); }
.top-line { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.hero-actions { display: flex; gap: 8px; align-items: center; }
.title { font-size: 18px; font-weight: 700; color: #222; }
.hero-note { margin-top: 6px; font-size: 11px; line-height: 1.6; color: #8a94a6; }
.quick-tools-card { padding-top: 10px; padding-bottom: 10px; }
.quick-tools-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.quick-mini-tool { border: 1px solid #e9edf3; background: #fff; border-radius: 10px; padding: 8px 8px; text-align: left; }
.quick-mini-tool.primary { border-color: #b9dcff; background: #f6fbff; }
.quick-mini-tool.accent { border-color: #ffe0a3; background: #fffaf0; }
.quick-mini-tool:disabled { opacity: 0.6; }
.quick-mini-title { display: block; font-size: 12px; font-weight: 700; color: #1f2329; }
.quick-mini-desc { display: block; margin-top: 3px; font-size: 10px; line-height: 1.4; color: #8a94a6; }
.summary-card { overflow: hidden; }
.summary-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.summary-title { font-size: 16px; font-weight: 700; color: #222; line-height: 1.5; }
.summary-meta { margin-top: 4px; font-size: 12px; color: #999; }
.summary-sub { margin-top: 8px; font-size: 13px; line-height: 1.6; color: #666; }
.summary-bullets { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.summary-bullets.compact { gap: 6px; }
.summary-bullet { padding: 8px 10px; border-radius: 10px; background: #f7f8fa; }
.bullet-label { display: block; font-size: 11px; color: #999; }
.bullet-value { display: block; margin-top: 2px; font-size: 13px; line-height: 1.5; color: #222; }
.feedback-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.feedback-meta { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 8px; font-size: 12px; color: #666; }
.section-title { font-size: 15px; font-weight: 700; color: #222; margin-bottom: 8px; }
.reason-list, .risk-list { display: flex; flex-direction: column; gap: 6px; }
.reason-list.compact { gap: 5px; }
.reason-item, .risk-item { padding: 8px 10px; border-radius: 10px; background: #f7f8fa; font-size: 12px; line-height: 1.6; color: #333; }
.risk-item { background: #fff7f7; color: #a13a3a; }
.exec-card { padding: 10px; border-radius: 12px; background: #fffaf1; border: 1px solid #ffe6b8; margin-bottom: 8px; }
.exec-card:last-child { margin-bottom: 0; }
.exec-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.exec-title { font-size: 14px; font-weight: 700; color: #1f2329; }
.exec-line { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; }
.exec-label { font-size: 11px; color: #999; }
.exec-value { font-size: 12px; line-height: 1.6; color: #444; }
.action-card { padding: 10px; border-radius: 12px; background: #f7fbff; border: 1px solid #e8f3ff; margin-bottom: 8px; }
.action-card:last-child { margin-bottom: 0; }
.action-title { font-size: 14px; font-weight: 700; color: #1f2329; }
.action-desc { margin-top: 6px; font-size: 13px; line-height: 1.7; color: #666; }
.calendar-table-wrap, .nearby-table-wrap { width: 100%; overflow-x: auto; }
.calendar-table, .nearby-table { width: 100%; border-collapse: collapse; min-width: 560px; font-size: 12px; }
.calendar-table th, .calendar-table td, .nearby-table th, .nearby-table td { padding: 8px 6px; border-bottom: 1px solid #eef1f4; text-align: left; white-space: nowrap; }
.calendar-table th, .nearby-table th { color: #8a94a6; font-weight: 600; background: #fafbfc; }
.nearby-conclusion { font-size: 13px; line-height: 1.7; color: #444; margin-top: 8px; padding: 10px 12px; border-radius: 10px; background: #f8fbff; }
.data-note-card { padding-top: 10px; padding-bottom: 10px; }
.mini-note { font-size: 11px; line-height: 1.7; color: #888; margin-top: 4px; }
.mini-note.strong { color: #666; font-weight: 600; }
.cell-danger { color: #c93636; font-weight: 600; }
.cell-warning { color: #c07a00; font-weight: 600; }
.cell-ok { color: #1f8f55; font-weight: 600; }
.detail-fold { padding: 10px; }
.fold-summary { list-style: none; font-size: 14px; font-weight: 700; color: #222; cursor: pointer; }
.fold-tip { margin-left: 6px; font-size: 10px; font-weight: 400; color: #999; }
.fold-summary::-webkit-details-marker { display: none; }
.fold-summary::after { content: '展开'; float: right; font-size: 12px; font-weight: 400; color: #999; }
.detail-fold[open] .fold-summary::after { content: '收起'; }
</style>
