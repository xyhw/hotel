<!--
  AI 引擎配置（H5 管理后台共享组件）
  - 单一实现：系统设置页与独立的「AI 配置」菜单页都引用本组件，避免两处逻辑漂移
  - 仅限后台已配置的供应商与模型；主引擎 + 任意数量备选引擎
  - Key 永不回显明文：输入框留空提交 = 保持后台原值
  - promptVersion 不进 UI（由提示词注册表决定，界面覆盖会导致缓存失效混乱）
-->
<template>
  <div class="card ai-engine-card">
    <div class="section-title-row">
      <div class="section-title">AI 配置</div>
      <span class="title-hint">仅限后台已配置的供应商与模型</span>
    </div>

    <!-- 总开关 -->
    <div class="switch-row">
      <span>启用 AI 引擎</span>
      <input v-model="aiEngine.enabled" type="checkbox" />
    </div>
    <div class="switch-row">
      <span>流式输出（慢中转站必需）</span>
      <input v-model="aiEngine.stream" type="checkbox" />
    </div>
    <div class="switch-row">
      <span>全部失败后回退规则建议（最后防线）</span>
      <input v-model="aiEngine.fallbackToRules" type="checkbox" />
    </div>

    <!-- 主引擎 -->
    <div class="section-head">主引擎</div>
    <van-field v-model="aiEngine.provider" label="Provider" placeholder="openai-compatible" />
    <div class="row2">
      <van-field v-model="aiEngine.model" label="模型" placeholder="后台配置的模型名" />
      <van-field v-model="aiEngine.baseUrl" label="端点" placeholder="https://..." />
    </div>
    <div class="row2">
      <van-field v-model.number="aiEngine.timeoutMs" label="超时ms" type="digit" />
      <van-field v-model.number="aiEngine.maxTokens" label="输出上限" type="digit" />
    </div>
    <div class="row2">
      <van-field v-model.number="aiEngine.temperature" label="温度" type="number" />
      <van-field v-model="aiEngine.apiKey" label="Key" placeholder="留空保持不变" />
    </div>

    <!-- 备选模型 -->
    <div class="fb-head">
      <span>备选模型（主引擎失败/超时后按序切换）</span>
      <button class="mini-btn" type="button" @click="addFallback">+ 添加</button>
    </div>
    <div v-if="!aiEngine.fallbacks.length" class="fb-empty">
      暂无备选模型（建议至少配置 1 个，避免主引擎故障时直接退规则版）
    </div>
    <div v-for="(fb, idx) in aiEngine.fallbacks" :key="idx" class="fb-card">
      <div class="fb-title">
        <span>备选 {{ idx + 1 }}</span>
        <button class="mini-btn danger" type="button" @click="removeFallback(idx)">删除</button>
      </div>
      <van-field v-model="fb.provider" label="Provider" placeholder="openai-compatible" />
      <div class="row2">
        <van-field v-model="fb.model" label="模型" placeholder="模型名" />
        <van-field v-model="fb.baseUrl" label="端点" placeholder="https://..." />
      </div>
      <div class="row2">
        <van-field v-model="fb.apiKey" label="Key" placeholder="留空保持不变" />
        <van-field v-model.number="fb.timeoutMs" label="超时ms" type="digit" placeholder="留空继承主配置" />
      </div>
      <van-field v-model.number="fb.maxTokens" label="输出上限" type="digit" placeholder="留空继承主配置" />
    </div>

    <!-- 建议类型子配置 -->
    <div class="section-head">建议类型</div>
    <div class="switch-row">
      <span>Point 建议（采集时生成）</span>
      <input v-model="aiEngine.pointAdvice.enabled" type="checkbox" />
    </div>
    <van-field v-model.number="aiEngine.pointAdvice.cacheTtlSec" label="Point 缓存秒" type="digit" placeholder="0 = 不缓存" />
    <div class="switch-row">
      <span>Range 建议（H5 区间大盘）</span>
      <input v-model="aiEngine.rangeAdvice.enabled" type="checkbox" />
    </div>
    <van-field v-model.number="aiEngine.rangeAdvice.cacheTtlSec" label="Range 缓存秒" type="digit" placeholder="默认 600" />

    <button class="save-btn" type="button" :disabled="savingAiEngine" @click="saveAiEngine">
      {{ savingAiEngine ? '保存中…' : '保存 AI 配置' }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { showToast } from 'vant'
import { getAiAdviceConfig, saveAiAdviceConfig } from '../services/admin'

interface AiFallback {
  provider: string
  baseUrl: string
  model: string
  apiKey: string
  timeoutMs: number | null
  maxTokens: number | null
}

const aiEngine = reactive({
  enabled: false,
  provider: 'openai-compatible',
  model: '',
  baseUrl: '',
  apiKey: '',
  temperature: 0.2,
  maxTokens: 8192,
  timeoutMs: 120000,
  stream: true,
  fallbackToRules: true,
  fallbacks: [] as AiFallback[],
  pointAdvice: { enabled: true, cacheTtlSec: 0 },
  rangeAdvice: { enabled: true, cacheTtlSec: 600 },
})
const savingAiEngine = ref(false)

function addFallback() {
  aiEngine.fallbacks.push({ provider: 'openai-compatible', baseUrl: '', model: '', apiKey: '', timeoutMs: null, maxTokens: null })
}

function removeFallback(idx: number) {
  aiEngine.fallbacks.splice(idx, 1)
}

function hydrateAiEngine(cfg: any) {
  aiEngine.enabled = cfg?.enabled === true
  aiEngine.provider = cfg?.provider || 'openai-compatible'
  aiEngine.model = cfg?.model || ''
  aiEngine.baseUrl = cfg?.baseUrl || ''
  aiEngine.apiKey = ''
  aiEngine.temperature = Number(cfg?.temperature ?? 0.2)
  aiEngine.maxTokens = Number(cfg?.maxTokens || 8192)
  aiEngine.timeoutMs = Number(cfg?.timeoutMs || 120000)
  aiEngine.stream = cfg?.stream === true
  aiEngine.fallbackToRules = cfg?.fallbackToRules !== false
  aiEngine.fallbacks = (Array.isArray(cfg?.fallbacks) ? cfg.fallbacks : []).map((f: any) => ({
    provider: f?.provider || 'openai-compatible',
    baseUrl: f?.baseUrl || '',
    model: f?.model || '',
    apiKey: '',
    timeoutMs: f?.timeoutMs ?? null,
    maxTokens: f?.maxTokens ?? null,
  }))
  aiEngine.pointAdvice.enabled = cfg?.pointAdvice?.enabled !== false
  aiEngine.pointAdvice.cacheTtlSec = Number(cfg?.pointAdvice?.cacheTtlSec ?? 0)
  aiEngine.rangeAdvice.enabled = cfg?.rangeAdvice?.enabled !== false
  aiEngine.rangeAdvice.cacheTtlSec = Number(cfg?.rangeAdvice?.cacheTtlSec ?? 600)
}

async function load() {
  try {
    const res = await getAiAdviceConfig()
    hydrateAiEngine(res?.config || {})
  } catch (e: any) {
    showToast(e?.message || 'AI 配置加载失败')
  }
}

async function saveAiEngine() {
  if (!aiEngine.model.trim() || !aiEngine.baseUrl.trim()) {
    showToast('主模型与端点必填')
    return
  }
  savingAiEngine.value = true
  try {
    const fallbacks = aiEngine.fallbacks
      .filter((f) => f.model.trim() && f.baseUrl.trim())
      .map((f) => ({
        provider: f.provider || 'openai-compatible',
        baseUrl: f.baseUrl.trim(),
        model: f.model.trim(),
        apiKey: f.apiKey.trim(),
        ...(f.timeoutMs ? { timeoutMs: Number(f.timeoutMs) } : {}),
        ...(f.maxTokens ? { maxTokens: Number(f.maxTokens) } : {}),
      }))
    await saveAiAdviceConfig({
      enabled: aiEngine.enabled,
      provider: aiEngine.provider,
      model: aiEngine.model.trim(),
      baseUrl: aiEngine.baseUrl.trim(),
      apiKey: aiEngine.apiKey.trim(),
      temperature: Number(aiEngine.temperature) || 0.2,
      maxTokens: Number(aiEngine.maxTokens) || 8192,
      timeoutMs: Number(aiEngine.timeoutMs) || 120000,
      stream: aiEngine.stream,
      fallbackToRules: aiEngine.fallbackToRules,
      outputMode: 'json',
      fallbacks,
      pointAdvice: {
        enabled: aiEngine.pointAdvice.enabled,
        cacheTtlSec: Number(aiEngine.pointAdvice.cacheTtlSec) || 0,
      },
      rangeAdvice: {
        enabled: aiEngine.rangeAdvice.enabled,
        cacheTtlSec: Number(aiEngine.rangeAdvice.cacheTtlSec) || 600,
      },
    })
    showToast('AI 配置已保存（即时生效）')
    await load()
  } catch (e: any) {
    showToast(e?.message || '保存失败')
  } finally {
    savingAiEngine.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.ai-engine-card { border-left: 3px solid #2f54eb; }
.section-title-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.section-title { font-size: 15px; font-weight: 700; color: #1f2d3d; }
.title-hint { font-size: 11px; color: #98a2b3; }
.switch-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; font-size: 13px; color: #333; }
.row2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.section-head { margin: 14px 0 6px; padding-top: 10px; border-top: 1px solid #f0f1f3; font-size: 13px; font-weight: 600; color: #1f2d3d; }
.fb-head { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; font-size: 13px; font-weight: 600; color: #333; }
.fb-card { border: 1px solid #eef0f3; border-radius: 8px; padding: 6px 4px 2px; margin-top: 8px; background: #fafbfc; }
.fb-title { display: flex; justify-content: space-between; align-items: center; padding: 2px 8px 4px; font-size: 12px; color: #666; }
.fb-empty { margin-top: 8px; padding: 10px; border: 1px dashed #e4e7ec; border-radius: 8px; font-size: 12px; color: #98a2b3; text-align: center; }
.mini-btn { border: 1px solid #d0d5dd; background: #fff; border-radius: 6px; font-size: 12px; padding: 3px 10px; cursor: pointer; }
.mini-btn.danger { color: #d92d20; border-color: #f2b8b5; }
.save-btn { width: 100%; margin-top: 12px; padding: 10px 0; border: none; border-radius: 8px; background: #2f54eb; color: #fff; font-size: 14px; cursor: pointer; }
.save-btn:disabled { opacity: 0.6; }
</style>
