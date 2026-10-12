<template>
  <div class="page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title">套餐管理（权益配置）</div>
      <div class="sub">三档制：免费/专业/连锁，17 项权益字段全部实时生效。当前最小监控频率：{{ monitorIntervalMinLimit }} 分钟。</div>
      <div class="row2" style="margin-top:8px;">
        <select v-model.number="monitorIntervalMinLimitDraft" class="plain-select">
          <option v-for="x in [10, 12, 15, 20, 30, 45, 60]" :key="x" :value="x">全局最小频率 {{ x }} 分钟</option>
        </select>
        <van-button type="primary" size="small" block @click="saveMinLimit">保存全局下限</van-button>
      </div>
    </div>

    <div class="card">
      <van-skeleton v-if="loading" title :row="4" />
      <van-empty v-else-if="plans.length===0" description="暂无套餐定义" />

      <div v-else class="list">
        <div v-for="p in plans" :key="p.code" class="plan-item">
          <div class="head">
            <div class="name">{{ p.name }} <span class="sub">({{ p.code }})</span></div>
            <div :class="p._enabled ? 'ok' : 'bad'">{{ p._enabled ? '启用' : '停用' }}</div>
          </div>

          <div class="grid2">
            <label class="field">
              <span>套餐状态</span>
              <select v-model="p._enabled" class="plain-select">
                <option :value="true">启用</option>
                <option :value="false">停用</option>
              </select>
            </label>

            <label class="field">
              <span>每月积分价格</span>
              <select v-model.number="p._creditCostMonthly" class="plain-select">
                <option v-for="x in creditCostOptions" :key="x" :value="x">{{ x }} 积分</option>
              </select>
            </label>

            <label class="field">
              <span>监控酒店数量上限</span>
              <select v-model.number="p._hotelLimit" class="plain-select">
                <option v-for="x in hotelLimitOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>默认监控频率（分钟）</span>
              <select v-model.number="p._monitorIntervalMin" class="plain-select">
                <option v-for="x in monitorIntervalOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>立即采集次数/天</span>
              <select v-model.number="p._instantScrapeDailyLimit" class="plain-select">
                <option v-for="x in instantScrapeOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>AI 研判次数/月</span>
              <select v-model.number="p._aiAdviceMonthlyLimit" class="plain-select">
                <option v-for="x in aiAdviceOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>库存字段可见</span>
              <select v-model="p._stockFieldVisible" class="plain-select">
                <option :value="true">开启</option>
                <option :value="false">关闭</option>
              </select>
            </label>

            <label class="field">
              <span>高级对比（溢价/价差/库存）</span>
              <select v-model="p._premiumCompareEnabled" class="plain-select">
                <option :value="true">开启</option>
                <option :value="false">关闭</option>
              </select>
            </label>

            <label class="field">
              <span>竞争圈家数</span>
              <select v-model.number="p._competitorLimit" class="plain-select">
                <option v-for="x in competitorLimitOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>跨集团圈选</span>
              <select v-model="p._competitorCrossBrandEnabled" class="plain-select">
                <option :value="true">允许</option>
                <option :value="false">仅本集团</option>
              </select>
            </label>

            <label class="field">
              <span>竞争圈修改冷却（天）</span>
              <select v-model.number="p._competitorChangeCooldownDays" class="plain-select">
                <option v-for="x in cooldownOptions" :key="x" :value="x">{{ x === 0 ? '不限' : `${x} 天` }}</option>
              </select>
            </label>

            <label class="field">
              <span>生效告警规则上限</span>
              <select v-model.number="p._alertActiveRuleLimit" class="plain-select">
                <option v-for="x in alertActiveRuleOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>允许自建告警规则</span>
              <select v-model="p._alertCustomRuleEnabled" class="plain-select">
                <option :value="true">允许</option>
                <option :value="false">仅系统预设</option>
              </select>
            </label>

            <label class="field">
              <span>AI 日报</span>
              <select v-model="p._aiDailyReportEnabled" class="plain-select">
                <option :value="true">开启</option>
                <option :value="false">关闭</option>
              </select>
            </label>

            <label class="field">
              <span>自建企微机器人上限</span>
              <select v-model.number="p._wecomBotLimit" class="plain-select">
                <option v-for="x in wecomBotOptions" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>

            <label class="field">
              <span>企微群消息通知</span>
              <select v-model="p._wecomGroupNotifyEnabled" class="plain-select">
                <option :value="true">开启</option>
                <option :value="false">仅私聊</option>
              </select>
            </label>

            <label class="field">
              <span>公众号/飞书通道（预留）</span>
              <select v-model="p._multiChannelEnabled" class="plain-select">
                <option :value="true">开启</option>
                <option :value="false">关闭</option>
              </select>
            </label>

            <label class="field">
              <span>周报/月报</span>
              <select v-model="p._reportsAdvancedEnabled" class="plain-select">
                <option :value="true">开启</option>
                <option :value="false">关闭</option>
              </select>
            </label>
          </div>

          <div class="actions">
            <van-button type="primary" size="small" block @click="save(p)">保存套餐权益</van-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { getAdminOptions, getPlans, setMonitorIntervalMinLimit, updatePlanDef } from '../services/admin'

const loading = ref(false)
const plans = ref<any[]>([])

const creditCostOptions = [0, 19, 39, 59, 99, 199, 299, 499, 999, 1999]
const hotelLimitOptions = [1, 3, 5, 10, 20, 50, 100, 999]
const instantScrapeOptions = [0, 5, 10, 20, 50, 100, 200, 500, 1000]
const aiAdviceOptions = [0, 5, 20, 50, 100, 150, 300, 500, 900, 2000, 5000]
const competitorLimitOptions = [1, 3, 5, 8, 10, 15, 20]
const cooldownOptions = [0, 3, 7, 14, 30]
const alertActiveRuleOptions = [1, 3, 5, 10, 20, 50]
const wecomBotOptions = [0, 1, 2, 3, 5, 10]
const monitorIntervalOptions = ref<number[]>([15, 20, 30, 45, 60, 90, 120, 180, 240])
const monitorIntervalMinLimit = ref(15)
const monitorIntervalMinLimitDraft = ref(15)

const load = async () => {
  loading.value = true
  try {
    await ensureAdmin()
    const [opt, res] = await Promise.all([
      getAdminOptions().catch(() => null),
      getPlans(),
    ])

    const min = Number(opt?.monitorIntervalMinLimit)
    if (Number.isFinite(min) && min >= 1) {
      monitorIntervalMinLimit.value = Math.floor(min)
      monitorIntervalMinLimitDraft.value = Math.floor(min)
      const base = [15, 20, 30, 45, 60, 90, 120, 180, 240]
      const arr = Array.from(new Set([Math.floor(min), ...base.filter((x) => x >= min)])).sort((a, b) => a - b)
      monitorIntervalOptions.value = arr
    }

    plans.value = (res.plans || []).map((p: any) => ({
      ...p,
      _enabled: p.enabled !== false,
      _creditCostMonthly: Number(p.creditCostMonthly || 0),
      _hotelLimit: Number(p.hotelLimit || 1),
      _monitorIntervalMin: Number(p.monitorIntervalMin || 60),
      _instantScrapeDailyLimit: Number(p.instantScrapeDailyLimit || 0),
      _aiAdviceMonthlyLimit: Number(p.aiAdviceMonthlyLimit || 0),
      _stockFieldVisible: p.stockFieldVisible === true,
      _premiumCompareEnabled: p.premiumCompareEnabled === true,
      _competitorLimit: Number(p.competitorLimit || 3),
      _competitorCrossBrandEnabled: p.competitorCrossBrandEnabled === true,
      _competitorChangeCooldownDays: Number(p.competitorChangeCooldownDays ?? 0),
      _alertActiveRuleLimit: Number(p.alertActiveRuleLimit || 3),
      _alertCustomRuleEnabled: p.alertCustomRuleEnabled === true,
      _aiDailyReportEnabled: p.aiDailyReportEnabled === true,
      _wecomBotLimit: Number(p.wecomBotLimit || 0),
      _wecomGroupNotifyEnabled: p.wecomGroupNotifyEnabled === true,
      _multiChannelEnabled: p.multiChannelEnabled === true,
      _reportsAdvancedEnabled: p.reportsAdvancedEnabled === true,
    }))
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

const asBool = (v: any) => v === true || v === 'true'

const save = async (p: any) => {
  try {
    await updatePlanDef(p.code, {
      enabled: asBool(p._enabled),
      creditCostMonthly: Number(p._creditCostMonthly || 0),
      hotelLimit: Number(p._hotelLimit),
      monitorIntervalMin: Number(p._monitorIntervalMin),
      instantScrapeDailyLimit: Number(p._instantScrapeDailyLimit),
      aiAdviceMonthlyLimit: Number(p._aiAdviceMonthlyLimit),
      stockFieldVisible: asBool(p._stockFieldVisible),
      premiumCompareEnabled: asBool(p._premiumCompareEnabled),
      competitorLimit: Number(p._competitorLimit),
      competitorCrossBrandEnabled: asBool(p._competitorCrossBrandEnabled),
      competitorChangeCooldownDays: Number(p._competitorChangeCooldownDays || 0),
      alertActiveRuleLimit: Number(p._alertActiveRuleLimit),
      alertCustomRuleEnabled: asBool(p._alertCustomRuleEnabled),
      aiDailyReportEnabled: asBool(p._aiDailyReportEnabled),
      wecomBotLimit: Number(p._wecomBotLimit || 0),
      wecomGroupNotifyEnabled: asBool(p._wecomGroupNotifyEnabled),
      multiChannelEnabled: asBool(p._multiChannelEnabled),
      reportsAdvancedEnabled: asBool(p._reportsAdvancedEnabled),
    })
    showToast('已保存')
    await load()
  } catch (e: any) {
    showToast(e.message || '保存失败')
  }
}

const saveMinLimit = async () => {
  try {
    await setMonitorIntervalMinLimit(Number(monitorIntervalMinLimitDraft.value || 15))
    showToast('已更新全局最小频率')
    await load()
  } catch (e: any) {
    showToast(e.message || '更新失败')
  }
}

onMounted(load)
</script>

<style scoped>
.sub { color:#888; font-size:12px; }
.list { display:flex; flex-direction:column; gap:10px; }
.plan-item { border:1px solid #eee; border-radius:10px; padding:10px; }
.head { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
.name { font-weight:600; }
.grid2 { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.field { display:flex; flex-direction:column; gap:4px; font-size:12px; color:#666; }
.plain-select { width:100%; border:1px solid #ddd; border-radius:8px; padding:8px; background:#fff; }
.actions { margin-top:10px; }
.ok { color:#07c160; }
.bad { color:#ee0a24; }
</style>
