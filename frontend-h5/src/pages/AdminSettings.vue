<template>
  <div class="page">
    <div class="card" style="margin-bottom: 12px;">
      <div class="title">系统设置</div>
      <div class="sub-text">H5 先承接基础配置和系统摘要，复杂字段继续沿用 admin Web 深度编辑。</div>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div class="title">基础配置</div>
        <van-button size="small" type="primary" :loading="savingBase" @click="saveBase">保存</van-button>
      </div>
      <van-field v-model.number="baseConfig.scrapeInterval" label="采集间隔" type="digit" placeholder="分钟" />
      <van-field v-model="baseConfig.apiBaseUrl" label="API 地址" placeholder="http://localhost:3000/api" />
      <van-field v-model.number="baseConfig.jwtExpireDays" label="JWT 天数" type="digit" placeholder="天" />
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div class="title">界面主题</div>
        <van-button size="small" type="primary" :loading="savingTheme" @click="saveTheme">一键切换</van-button>
      </div>
      <div class="sub-text">“classic” 保持当前稳定界面，“editorial” 启用新的运营情报视觉风格。</div>
      <select v-model="themePreset" class="plain-select">
        <option value="classic">Classic · 旧版稳定</option>
        <option value="editorial">Editorial · 新版情报台</option>
      </select>
      <div class="theme-preview" :class="`theme-${themePreset}`">
        <div class="theme-preview-head">
          <span class="theme-pill">{{ themePreset === 'editorial' ? '新风格已启用' : '当前为经典风格' }}</span>
          <span class="theme-meta">{{ themePreset === 'editorial' ? '更强层级 / 更鲜明信号 / 更高识别度' : '低风险 / 延续现有页面结构' }}</span>
        </div>
        <div class="theme-preview-grid">
          <div class="preview-stat">
            <span>今日重点</span>
            <strong>{{ themePreset === 'editorial' ? 'Signal Desk' : 'Classic Panel' }}</strong>
          </div>
          <div class="preview-stat">
            <span>风险感知</span>
            <strong>{{ themePreset === 'editorial' ? '更强' : '标准' }}</strong>
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div class="title">监控频率下限</div>
        <van-button size="small" type="primary" :loading="savingMonitorLimit" @click="saveMonitorLimit">保存</van-button>
      </div>
      <select v-model.number="monitorIntervalMinLimit" class="plain-select">
        <option v-for="item in [10, 12, 15, 20, 30, 45, 60]" :key="item" :value="item">{{ item }} 分钟</option>
      </select>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title-row">
        <div class="title">未来7天采集</div>
        <van-button size="small" type="primary" :loading="savingFuture7d" @click="saveFuture7d">保存</van-button>
      </div>
      <div class="switch-row">
        <span>启用定时任务</span>
        <input v-model="future7d.enabled" type="checkbox" />
      </div>
      <div class="row2">
        <van-field v-model.number="future7d.hour" label="小时" type="digit" placeholder="0-23" />
        <van-field v-model.number="future7d.minute" label="分钟" type="digit" placeholder="0-59" />
      </div>
    </div>

    <div class="card" style="margin-bottom: 12px;">
      <div class="title">AI 配置摘要</div>
      <div class="summary-list">
        <div class="summary-row"><span>引擎</span><span>{{ aiSummary.enabled ? '已启用' : '未启用' }}</span></div>
        <div class="summary-row"><span>Provider</span><span>{{ aiSummary.provider || '-' }}</span></div>
        <div class="summary-row"><span>模型</span><span>{{ aiSummary.model || '-' }}</span></div>
        <div class="summary-row"><span>Point 建议</span><span>{{ aiSummary.pointEnabled ? '开启' : '关闭' }}</span></div>
        <div class="summary-row"><span>Range 建议</span><span>{{ aiSummary.rangeEnabled ? '开启' : '关闭' }}</span></div>
      </div>
    </div>

    <div class="card">
      <div class="title">邮件与规则摘要</div>
      <div class="summary-list">
        <div class="summary-row"><span>邮件中心</span><span>{{ mailSummary.enabled ? '已启用' : '未启用' }}</span></div>
        <div class="summary-row"><span>服务商</span><span>{{ mailSummary.provider || '-' }}</span></div>
        <div class="summary-row"><span>发件地址</span><span>{{ mailSummary.fromAddress || '-' }}</span></div>
        <div class="summary-row"><span>Point 规则数</span><span>{{ ruleSummary.pointCount }}</span></div>
        <div class="summary-row"><span>Range 规则数</span><span>{{ ruleSummary.rangeCount }}</span></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { applyThemePreset, normalizeThemePreset } from '../services/theme'
import {
  getAdminOptions,
  getAiAdviceConfig,
  getAiRuleConfig,
  getFuture7dConfig,
  getMailConfig,
  getSystemConfig,
  saveFuture7dConfig,
  saveSystemConfig,
  setMonitorIntervalMinLimit,
} from '../services/admin'

const baseConfig = reactive({
  scrapeInterval: 10,
  apiBaseUrl: '',
  jwtExpireDays: 30,
})
const future7d = reactive({
  enabled: true,
  hour: 15,
  minute: 0,
})
const aiSummary = reactive({
  enabled: false,
  provider: '',
  model: '',
  pointEnabled: false,
  rangeEnabled: false,
})
const mailSummary = reactive({
  enabled: false,
  provider: '',
  fromAddress: '',
})
const ruleSummary = reactive({
  pointCount: 0,
  rangeCount: 0,
})

const monitorIntervalMinLimit = ref(15)
const themePreset = ref<'classic' | 'editorial'>('classic')
const savingBase = ref(false)
const savingFuture7d = ref(false)
const savingMonitorLimit = ref(false)
const savingTheme = ref(false)

async function load() {
  try {
    await ensureAdmin()
    const [options, configRes, futureRes, aiRes, ruleRes, mailRes] = await Promise.all([
      getAdminOptions().catch(() => null),
      getSystemConfig().catch(() => ({ config: {} })),
      getFuture7dConfig().catch(() => ({ enabled: true, hour: 15, minute: 0 })),
      getAiAdviceConfig().catch(() => null),
      getAiRuleConfig().catch(() => null),
      getMailConfig().catch(() => null),
    ])

    if (options?.monitorIntervalMinLimit) {
      monitorIntervalMinLimit.value = Number(options.monitorIntervalMinLimit)
    }

    const config = configRes?.config || {}
    baseConfig.scrapeInterval = Number(config.scrapeInterval || 10)
    baseConfig.apiBaseUrl = String(config.apiBaseUrl || '')
    baseConfig.jwtExpireDays = Number(config.jwtExpireDays || 30)
    themePreset.value = normalizeThemePreset(String(config['ui.themePreset'] || 'classic'))

    future7d.enabled = futureRes?.enabled !== false
    future7d.hour = Number(futureRes?.hour || 15)
    future7d.minute = Number(futureRes?.minute || 0)

    const ai = aiRes?.config || {}
    aiSummary.enabled = ai.enabled === true
    aiSummary.provider = ai.provider || ''
    aiSummary.model = ai.model || ''
    aiSummary.pointEnabled = ai.pointAdvice?.enabled === true
    aiSummary.rangeEnabled = ai.rangeAdvice?.enabled === true

    const rule = ruleRes?.config || {}
    ruleSummary.pointCount = Object.keys(rule.point || {}).length
    ruleSummary.rangeCount = Object.keys(rule.range || {}).length

    const mail = mailRes?.config || {}
    mailSummary.enabled = mail.enabled === true
    mailSummary.provider = mail.provider || ''
    mailSummary.fromAddress = mail.fromAddress || ''
  } catch (error: any) {
    showToast(error.message || '加载失败')
  }
}

async function saveBase() {
  savingBase.value = true
  try {
    await saveSystemConfig({
      scrapeInterval: Number(baseConfig.scrapeInterval || 10),
      apiBaseUrl: String(baseConfig.apiBaseUrl || ''),
      jwtExpireDays: Number(baseConfig.jwtExpireDays || 30),
    })
    showToast('基础配置已保存')
  } catch (error: any) {
    showToast(error.message || '保存失败')
  } finally {
    savingBase.value = false
  }
}

async function saveTheme() {
  savingTheme.value = true
  try {
    await saveSystemConfig({
      'ui.themePreset': themePreset.value,
    })
    applyThemePreset(themePreset.value)
    showToast('界面主题已切换')
  } catch (error: any) {
    showToast(error.message || '保存失败')
  } finally {
    savingTheme.value = false
  }
}

async function saveMonitorLimit() {
  savingMonitorLimit.value = true
  try {
    await setMonitorIntervalMinLimit(Number(monitorIntervalMinLimit.value || 15))
    showToast('监控频率下限已保存')
  } catch (error: any) {
    showToast(error.message || '保存失败')
  } finally {
    savingMonitorLimit.value = false
  }
}

async function saveFuture7d() {
  savingFuture7d.value = true
  try {
    await saveFuture7dConfig({
      enabled: future7d.enabled,
      hour: Number(future7d.hour || 15),
      minute: Number(future7d.minute || 0),
    })
    showToast('未来7天采集配置已保存')
  } catch (error: any) {
    showToast(error.message || '保存失败')
  } finally {
    savingFuture7d.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.sub-text { font-size: 12px; color: #888; line-height: 1.6; }
.title-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.plain-select { width: 100%; border: 1px solid #ddd; border-radius: 8px; padding: 8px; background: #fff; }
.switch-row { margin-top: 8px; display: flex; justify-content: space-between; align-items: center; font-size: 14px; color: #333; }
.row2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.summary-list { display: flex; flex-direction: column; gap: 8px; }
.summary-row { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; color: #444; border-bottom: 1px solid #f2f3f5; padding-bottom: 8px; }
.theme-preview { margin-top: 12px; border-radius: 14px; padding: 12px; border: 1px solid #e6e8eb; background: linear-gradient(180deg, #f8fafc 0%, #ffffff 100%); }
.theme-preview.theme-editorial { border-color: #d8c2a4; background: linear-gradient(180deg, #f7efe3 0%, #fffaf4 100%); }
.theme-preview-head { display: flex; flex-direction: column; gap: 6px; }
.theme-pill { display: inline-flex; align-self: flex-start; padding: 4px 10px; border-radius: 999px; font-size: 11px; background: rgba(25, 137, 250, 0.1); color: #0b5cad; }
.theme-preview.theme-editorial .theme-pill { background: rgba(134, 74, 36, 0.12); color: #6c3f1f; }
.theme-meta { font-size: 12px; color: #666; line-height: 1.6; }
.theme-preview-grid { margin-top: 12px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.preview-stat { border-radius: 12px; padding: 10px; background: rgba(255, 255, 255, 0.82); border: 1px solid rgba(15, 23, 42, 0.06); display: flex; flex-direction: column; gap: 4px; }
.preview-stat span { font-size: 11px; color: #888; }
.preview-stat strong { font-size: 13px; color: #222; }
</style>
