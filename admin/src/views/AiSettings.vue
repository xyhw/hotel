<template>
  <div class="page-container">
    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>AI 引擎配置</span>
          <div style="display:flex; gap:8px;">
            <el-button @click="handleFetchModels" :loading="loadingModels" :disabled="!aiAdvice.baseUrl || !aiAdvice.apiKey">拉取模型</el-button>
            <el-button @click="handleTestAi" :loading="testingAi" :disabled="!aiAdvice.baseUrl || !aiAdvice.apiKey || !aiAdvice.model">测试连接</el-button>
            <el-button type="primary" @click="handleSaveAi" :loading="savingAi">保存 AI 配置</el-button>
          </div>
        </div>
      </template>

      <el-form :model="aiAdvice" label-width="160px" v-loading="loading">
        <el-alert type="info" :closable="false" show-icon style="margin-bottom: 16px">
          <template #default>
            <div style="display:flex; flex-wrap:wrap; gap:16px;">
              <div><b>状态：</b>{{ aiAdvice.enabled ? '已启用' : '未启用' }}</div>
              <div><b>Provider：</b>{{ providerLabel(aiAdvice.provider) }}</div>
              <div><b>模型：</b>{{ aiAdvice.model || '未配置' }}</div>
              <div><b>API Key：</b>{{ aiAdvice.apiKeySet ? '已配置' : '未配置' }}</div>
            </div>
          </template>
        </el-alert>

        <el-form-item label="启用 AI 引擎"><el-switch v-model="aiAdvice.enabled" /></el-form-item>
        <el-form-item label="流式输出">
          <el-switch v-model="aiAdvice.stream" />
          <span style="margin-left:8px; color:#909399; font-size:12px;">慢中转站必需（非流式长请求会被代理硬超时掐断）</span>
        </el-form-item>
        <el-form-item label="失败回退规则"><el-switch v-model="aiAdvice.fallbackToRules" /></el-form-item>
        <el-form-item label="Provider">
          <el-select v-model="aiAdvice.provider" style="width: 280px" @change="onProviderChange">
            <el-option label="OpenAI Compatible" value="openai-compatible" />
            <el-option label="Claude / Anthropic" value="claude" />
            <el-option label="Gemini" value="gemini" />
          </el-select>
        </el-form-item>
        <el-form-item label="模型名"><el-input v-model="aiAdvice.model" placeholder="如 gpt-4o-mini / claude-3-5-sonnet" /></el-form-item>
        <el-form-item label="Base URL"><el-input v-model="aiAdvice.baseUrl" placeholder="https://api.openai.com/v1" /></el-form-item>
        <el-form-item label="API Key"><el-input v-model="aiAdvice.apiKey" type="password" show-password placeholder="留空表示不更新" /></el-form-item>
        <el-form-item label="Temperature"><el-input-number v-model="aiAdvice.temperature" :min="0" :max="1.5" :step="0.1" /></el-form-item>
        <el-form-item label="Max Tokens"><el-input-number v-model="aiAdvice.maxTokens" :min="200" :max="32768" :step="100" /></el-form-item>
        <el-form-item label="超时(ms)"><el-input-number v-model="aiAdvice.timeoutMs" :min="1000" :max="600000" :step="1000" /></el-form-item>
        <el-form-item label="Point 建议">
          <el-switch v-model="aiAdvice.pointAdvice.enabled" />
          <el-input v-model="aiAdvice.pointAdvice.promptVersion" style="width: 120px; margin-left: 12px" />
          <el-input-number v-model="aiAdvice.pointAdvice.cacheTtlSec" :min="0" :max="86400" :step="60" style="margin-left: 12px" />
        </el-form-item>
        <el-form-item label="Range 建议">
          <el-switch v-model="aiAdvice.rangeAdvice.enabled" />
          <el-input v-model="aiAdvice.rangeAdvice.promptVersion" style="width: 120px; margin-left: 12px" />
          <el-input-number v-model="aiAdvice.rangeAdvice.cacheTtlSec" :min="0" :max="86400" :step="60" style="margin-left: 12px" />
        </el-form-item>

        <el-divider content-position="left">备选模型（主引擎失败/超时后按序切换）</el-divider>
        <el-form-item>
          <el-button size="small" @click="addFallback">+ 添加备选模型</el-button>
          <span v-if="!aiAdvice.fallbacks.length" style="margin-left:12px; color:#909399; font-size:12px;">
            暂无备选模型（建议至少配置 1 个，避免主引擎故障时直接退规则版）
          </span>
        </el-form-item>
        <div v-for="(fb, idx) in aiAdvice.fallbacks" :key="idx" class="fallback-card">
          <div class="fallback-head">
            <b>备选 {{ idx + 1 }}</b>
            <el-button link type="danger" size="small" @click="removeFallback(idx)">删除</el-button>
          </div>
          <el-form-item label="Provider">
            <el-input v-model="fb.provider" placeholder="openai-compatible" style="width: 280px" />
          </el-form-item>
          <el-form-item label="模型名"><el-input v-model="fb.model" placeholder="模型名" /></el-form-item>
          <el-form-item label="Base URL"><el-input v-model="fb.baseUrl" placeholder="https://..." /></el-form-item>
          <el-form-item label="API Key">
            <el-input v-model="fb.apiKey" type="password" show-password placeholder="留空保持不变" />
          </el-form-item>
          <el-form-item label="超时(ms)">
            <el-input-number v-model="fb.timeoutMs" :min="0" :max="600000" :step="1000" placeholder="留空继承主配置" />
          </el-form-item>
          <el-form-item label="Max Tokens">
            <el-input-number v-model="fb.maxTokens" :min="0" :max="32768" :step="100" placeholder="留空继承主配置" />
          </el-form-item>
        </div>

        <el-alert v-if="aiTestResult" :type="aiTestResult.ok ? 'success' : 'error'" :closable="false" show-icon style="margin-top: 12px">
          <template #default>
            <div><b>状态：</b>{{ aiTestResult.ok ? '连接成功' : '连接失败' }}</div>
            <div><b>耗时：</b>{{ aiTestResult.durationMs }} ms</div>
            <div v-if="aiTestResult.message"><b>消息：</b>{{ aiTestResult.message }}</div>
          </template>
        </el-alert>

        <div v-if="availableModels.length" class="model-chip-wrap">
          <el-tag v-for="item in availableModels" :key="item.id" class="model-chip" :type="aiAdvice.model === item.id ? 'primary' : 'info'" @click="aiAdvice.model = item.id">
            {{ item.label || item.id }}
          </el-tag>
        </div>
      </el-form>
    </el-card>

    <el-card shadow="never" style="margin-bottom: 16px;">
      <template #header>
        <div class="card-header">
          <span>规则建议</span>
          <el-button type="primary" size="small" @click="handleSaveRule" :loading="savingRule">保存规则</el-button>
        </div>
      </template>

      <el-form :model="aiRule" label-width="190px" v-loading="loading">
        <el-divider content-position="left">Point 规则</el-divider>
        <el-form-item label="soldOutHold"><el-input-number v-model="aiRule.point.soldOutHold" :min="0" :max="100" :step="1" /></el-form-item>
        <el-form-item label="gapVsNearbyUp"><el-input-number v-model="aiRule.point.gapVsNearbyUp" :min="-100" :max="0" :step="1" /></el-form-item>
        <el-form-item label="gapVsNearbyDown"><el-input-number v-model="aiRule.point.gapVsNearbyDown" :min="0" :max="100" :step="1" /></el-form-item>

        <el-divider content-position="left">Range 规则</el-divider>
        <el-form-item label="holdOrUpSoldOutAvg"><el-input-number v-model="aiRule.range.holdOrUpSoldOutAvg" :min="0" :max="100" :step="1" /></el-form-item>
        <el-form-item label="holdOrUpTightRate"><el-input-number v-model="aiRule.range.holdOrUpTightRate" :min="0" :max="100" :step="1" /></el-form-item>
        <el-form-item label="weekendPremiumUp"><el-input-number v-model="aiRule.range.weekendPremiumUp" :min="0" :max="100" :step="1" /></el-form-item>
        <el-form-item label="gapVsNearbyUp"><el-input-number v-model="aiRule.range.gapVsNearbyUp" :min="-100" :max="0" :step="1" /></el-form-item>
      </el-form>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>规则可观测</span>
          <el-button size="small" @click="loadAll" :loading="loading">刷新</el-button>
        </div>
      </template>

      <el-divider content-position="left">未来7天</el-divider>
      <div class="obs-box" v-if="aiRuleObservability.future7d?.length">
        <table class="obs-table">
          <thead>
            <tr>
              <th>规则名</th>
              <th>默认值</th>
              <th>当前值</th>
              <th>后台值</th>
              <th>最终值</th>
              <th>来源</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in aiRuleObservability.future7d" :key="`future-${row.key}`">
              <td>{{ row.label }}</td>
              <td>{{ row.baseline }}</td>
              <td>{{ row.current }}</td>
              <td>{{ row.configured }}</td>
              <td><b>{{ row.final }}</b></td>
              <td>{{ row.source }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <el-divider content-position="left">近7天 Point</el-divider>
      <div class="obs-box" v-if="aiRuleObservability.point7d?.length">
        <table class="obs-table">
          <thead>
            <tr>
              <th>规则名</th>
              <th>默认值</th>
              <th>当前值</th>
              <th>后台值</th>
              <th>最终值</th>
              <th>来源</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in aiRuleObservability.point7d" :key="`point-${row.key}`">
              <td>{{ row.label }}</td>
              <td>{{ row.baseline }}</td>
              <td>{{ row.current }}</td>
              <td>{{ row.configured }}</td>
              <td><b>{{ row.final }}</b></td>
              <td>{{ row.source }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  fetchAiAdviceModels,
  getAiAdviceConfig,
  getAiRuleConfig,
  getAiRuleObservability,
  saveAiAdviceConfig,
  saveAiRuleConfig,
  testAiAdviceModel,
} from '../api/admin'
import { defaultAiAdvice, defaultAiRule, providerLabel } from '../settings/defaults'

const loading = ref(false)
const savingAi = ref(false)
const savingRule = ref(false)
const loadingModels = ref(false)
const testingAi = ref(false)
const availableModels = ref([])
const aiTestResult = ref(null)
const aiAdvice = ref(JSON.parse(JSON.stringify(defaultAiAdvice)))
const aiRule = ref(JSON.parse(JSON.stringify(defaultAiRule)))
const aiRuleObservability = ref({ future7d: [], point7d: [] })

function addFallback() {
  if (!Array.isArray(aiAdvice.value.fallbacks)) aiAdvice.value.fallbacks = []
  aiAdvice.value.fallbacks.push({ provider: 'openai-compatible', baseUrl: '', model: '', apiKey: '', timeoutMs: null, maxTokens: null })
}

function removeFallback(idx) {
  if (Array.isArray(aiAdvice.value.fallbacks)) aiAdvice.value.fallbacks.splice(idx, 1)
}

function onProviderChange() {
  availableModels.value = []
  aiTestResult.value = null
  if (aiAdvice.value.provider === 'openai-compatible' && !aiAdvice.value.baseUrl) aiAdvice.value.baseUrl = 'https://api.openai.com/v1'
  if (aiAdvice.value.provider === 'claude' && !aiAdvice.value.baseUrl) aiAdvice.value.baseUrl = 'https://api.anthropic.com/v1'
  if (aiAdvice.value.provider === 'gemini' && !aiAdvice.value.baseUrl) aiAdvice.value.baseUrl = 'https://generativelanguage.googleapis.com/v1beta'
}

async function handleFetchModels() {
  loadingModels.value = true
  try {
    const res = await fetchAiAdviceModels({
      provider: aiAdvice.value.provider,
      baseUrl: aiAdvice.value.baseUrl,
      apiKey: aiAdvice.value.apiKey,
      timeoutMs: aiAdvice.value.timeoutMs,
    })
    availableModels.value = Array.isArray(res?.models) ? res.models : []
    ElMessage.success(`已拉取 ${availableModels.value.length} 个模型`)
  } catch (error) {
    ElMessage.error('拉取模型失败')
  } finally {
    loadingModels.value = false
  }
}

async function handleTestAi() {
  testingAi.value = true
  try {
    const res = await testAiAdviceModel({
      provider: aiAdvice.value.provider,
      baseUrl: aiAdvice.value.baseUrl,
      apiKey: aiAdvice.value.apiKey,
      model: aiAdvice.value.model,
      temperature: aiAdvice.value.temperature,
      maxTokens: aiAdvice.value.maxTokens,
      timeoutMs: aiAdvice.value.timeoutMs,
    })
    aiTestResult.value = res?.result || { ok: true }
    ElMessage.success('模型测试通过')
  } catch (error) {
    aiTestResult.value = {
      ok: false,
      durationMs: 0,
      message: error?.error || error?.message || '未知错误',
    }
    ElMessage.error('模型测试失败')
  } finally {
    testingAi.value = false
  }
}

async function handleSaveAi() {
  savingAi.value = true
  try {
    const payload = {
      enabled: !!aiAdvice.value.enabled,
      provider: aiAdvice.value.provider,
      model: aiAdvice.value.model,
      baseUrl: aiAdvice.value.baseUrl,
      temperature: aiAdvice.value.temperature,
      maxTokens: aiAdvice.value.maxTokens,
      timeoutMs: aiAdvice.value.timeoutMs,
      stream: !!aiAdvice.value.stream,
      fallbackToRules: !!aiAdvice.value.fallbackToRules,
      outputMode: aiAdvice.value.outputMode,
      // 备选引擎：空的剔除；apiKey 留空 = 后端按序回填原 key
      fallbacks: (Array.isArray(aiAdvice.value.fallbacks) ? aiAdvice.value.fallbacks : [])
        .filter((f) => f && f.model && f.baseUrl)
        .map((f) => ({
          provider: f.provider || 'openai-compatible',
          baseUrl: f.baseUrl,
          model: f.model,
          apiKey: f.apiKey || '',
          ...(f.timeoutMs ? { timeoutMs: Number(f.timeoutMs) } : {}),
          ...(f.maxTokens ? { maxTokens: Number(f.maxTokens) } : {}),
        })),
      pointAdvice: {
        enabled: !!aiAdvice.value.pointAdvice.enabled,
        promptVersion: aiAdvice.value.pointAdvice.promptVersion,
        cacheTtlSec: aiAdvice.value.pointAdvice.cacheTtlSec,
      },
      rangeAdvice: {
        enabled: !!aiAdvice.value.rangeAdvice.enabled,
        promptVersion: aiAdvice.value.rangeAdvice.promptVersion,
        cacheTtlSec: aiAdvice.value.rangeAdvice.cacheTtlSec,
      },
    }
    if (aiAdvice.value.apiKey) payload.apiKey = aiAdvice.value.apiKey
    const saved = await saveAiAdviceConfig(payload)
    aiAdvice.value = {
      ...defaultAiAdvice,
      ...(saved?.config || payload),
      pointAdvice: { ...defaultAiAdvice.pointAdvice, ...((saved?.config || payload).pointAdvice || {}) },
      rangeAdvice: { ...defaultAiAdvice.rangeAdvice, ...((saved?.config || payload).rangeAdvice || {}) },
      apiKey: '',
      apiKeySet: saved?.config?.apiKeySet ?? false,
    }
    ElMessage.success('AI 配置已保存')
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    savingAi.value = false
  }
}

async function handleSaveRule() {
  savingRule.value = true
  try {
    const saved = await saveAiRuleConfig({ point: aiRule.value.point, range: aiRule.value.range })
    aiRule.value = { ...defaultAiRule, ...(saved?.config || {}), explainers: saved?.config?.explainers || defaultAiRule.explainers }
    ElMessage.success('规则配置已保存')
    await loadAll()
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    savingRule.value = false
  }
}

async function loadAll() {
  loading.value = true
  try {
    const [aiRes, ruleRes, obsRes] = await Promise.all([getAiAdviceConfig(), getAiRuleConfig(), getAiRuleObservability()])
    if (aiRes?.config) {
      aiAdvice.value = {
        ...defaultAiAdvice,
        ...aiRes.config,
        pointAdvice: { ...defaultAiAdvice.pointAdvice, ...(aiRes.config.pointAdvice || {}) },
        rangeAdvice: { ...defaultAiAdvice.rangeAdvice, ...(aiRes.config.rangeAdvice || {}) },
        apiKey: '',
      }
    }
    if (ruleRes?.config) aiRule.value = { ...defaultAiRule, ...ruleRes.config, explainers: ruleRes.config.explainers || defaultAiRule.explainers }
    if (obsRes?.observability) aiRuleObservability.value = obsRes.observability
  } catch (error) {
    ElMessage.error('加载 AI 配置失败')
  } finally {
    loading.value = false
  }
}

onMounted(loadAll)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; gap:12px; font-weight:600; }
.model-chip-wrap { margin-top: 12px; display:flex; flex-wrap:wrap; gap:8px; }
.model-chip { cursor:pointer; }
.obs-box { overflow-x:auto; }
.obs-table { width:100%; border-collapse:collapse; font-size:12px; }
.obs-table th, .obs-table td { padding:8px 10px; border-bottom:1px solid #ebeef5; text-align:left; white-space:nowrap; }
.obs-table th { background:#fafafa; color:#909399; }
.fallback-card { border: 1px solid #ebeef5; border-radius: 8px; padding: 12px 12px 0; margin-bottom: 12px; background: #fafbfc; }
.fallback-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-size: 13px; }
</style>
