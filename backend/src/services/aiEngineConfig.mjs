import SystemConfig from '../models/SystemConfig.mjs';
import { getAdvicePromptId, getPrompt } from './promptRegistry.mjs';

function pickText(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function pickNumber(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const DEFAULT_AI_ENGINE_CONFIG = {
  enabled: false,
  provider: 'openai-compatible',
  baseUrl: '',
  apiKey: '',
  model: '',
  temperature: 0.2,
  maxTokens: 800,
  timeoutMs: 8000,
  fallbackToRules: true,
  outputMode: 'json',
  // promptVersion 语义：「可选钉住，否则跟随注册表」。
  // 这里绝不能写死版本号——否则注册表升版本（如 v1→v2）会被默认值短路，
  // 缓存 key 不变，旧建议缓存继续命中（2026-10-19 实踩过：llmMeta 恒 v1）。
  pointAdvice: {
    enabled: true,
    promptVersion: '',
    cacheTtlSec: 0,
  },
  rangeAdvice: {
    enabled: true,
    promptVersion: '',
    cacheTtlSec: 600,
  },
  // 兜底引擎列表：主引擎（上面的 baseUrl/model）熔断时按序轮询。
  // 每项 { provider, baseUrl, apiKey, model }，缺任一字段无效。
  fallbacks: [],
};

function normalizeSubConfig(input = {}, defaults = {}) {
  return {
    enabled: input?.enabled === undefined ? defaults.enabled !== false : input.enabled === true,
    // 空 = 未钉住 = 跟随注册表（由 aiAdviceLlm 回退到 promptDef.version）
    promptVersion: pickText(input?.promptVersion),
    cacheTtlSec: Math.max(0, Math.floor(pickNumber(input?.cacheTtlSec, defaults.cacheTtlSec ?? 0))),
  };
}

export function normalizeAiEngineConfig(input = {}) {
  return {
    enabled: input?.enabled === true,
    provider: pickText(input?.provider) || DEFAULT_AI_ENGINE_CONFIG.provider,
    baseUrl: pickText(input?.baseUrl),
    apiKey: pickText(input?.apiKey),
    model: pickText(input?.model),
    temperature: pickNumber(input?.temperature, DEFAULT_AI_ENGINE_CONFIG.temperature),
    maxTokens: Math.max(1, Math.floor(pickNumber(input?.maxTokens, DEFAULT_AI_ENGINE_CONFIG.maxTokens))),
    timeoutMs: Math.max(1000, Math.floor(pickNumber(input?.timeoutMs, DEFAULT_AI_ENGINE_CONFIG.timeoutMs))),
    // 2026-10-31：流式开关。中转站对「非流式长请求」有硬性代理超时（实测 45~270s 被掐断），
    // 流式只要持续有字节就不会被掐 —— 慢中转站下跑完长建议的唯一手段。
    stream: input?.stream === true,
    fallbackToRules: input?.fallbackToRules !== false,
    outputMode: pickText(input?.outputMode) || DEFAULT_AI_ENGINE_CONFIG.outputMode,
    pointAdvice: normalizeSubConfig(input?.pointAdvice, DEFAULT_AI_ENGINE_CONFIG.pointAdvice),
    rangeAdvice: normalizeSubConfig(input?.rangeAdvice, DEFAULT_AI_ENGINE_CONFIG.rangeAdvice),
    // 兜底引擎原样透传（结构校验由 engineRouter.normalizeFallbackEngines 负责）
    fallbacks: Array.isArray(input?.fallbacks) ? input.fallbacks : [],
  };
}

function migrateLegacyAiConfig(value = {}) {
  return {
    enabled: !!value.enabled,
    provider: value.provider,
    baseUrl: value.baseUrl,
    apiKey: value.apiKey,
    model: value.model,
    temperature: value.temperature,
    maxTokens: value.maxTokens,
    timeoutMs: value.timeoutMs,
    // 2026-10-31：必须透传 stream！这是白名单式重建对象，
    // 漏掉一个字段 = 该字段被永久丢弃（DB 存 true，读出来永远是默认 false）。
    stream: value.stream,
    fallbackToRules: value.fallbackToRules,
    outputMode: value.outputMode,
    pointAdvice: value.pointAdvice,
    rangeAdvice: value.rangeAdvice,
    fallbacks: value.fallbacks,
  };
}

export async function getAiEngineConfig() {
  const row = await SystemConfig.findOne({ key: 'aiAdvice.config' }).lean();
  const value = row?.value || {};
  return normalizeAiEngineConfig(migrateLegacyAiConfig(value));
}

export async function saveAiEngineConfig(input = {}, { preserveApiKey = true } = {}) {
  const existing = await getAiEngineConfig();
  const merged = normalizeAiEngineConfig({
    ...existing,
    ...input,
    pointAdvice: { ...existing.pointAdvice, ...(input?.pointAdvice || {}) },
    rangeAdvice: { ...existing.rangeAdvice, ...(input?.rangeAdvice || {}) },
    apiKey: preserveApiKey && (input?.apiKey === undefined || input?.apiKey === '')
      ? existing.apiKey
      : input?.apiKey,
  });

  await SystemConfig.findOneAndUpdate(
    { key: 'aiAdvice.config' },
    { value: merged },
    { upsert: true, new: true }
  );

  return merged;
}

export function toAiEngineAdminDto(config) {
  return {
    enabled: !!config.enabled,
    provider: config.provider,
    model: config.model,
    baseUrl: config.baseUrl,
    apiKeySet: Boolean(config.apiKey),
    // 2026-10-31：回显兜底引擎（含各自 timeoutMs/maxTokens），apiKey 只回是否已设置。
    // 之前不回显 → 后台无法展示/编辑兜底超时，运营只能改数据库。
    fallbacks: (Array.isArray(config.fallbacks) ? config.fallbacks : []).map((f) => ({
      provider: f?.provider || 'openai-compatible',
      baseUrl: f?.baseUrl || '',
      model: f?.model || '',
      apiKeySet: Boolean(f?.apiKey),
      ...(f?.timeoutMs != null ? { timeoutMs: f.timeoutMs } : {}),
      ...(f?.maxTokens != null ? { maxTokens: f.maxTokens } : {}),
    })),
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    timeoutMs: config.timeoutMs,
    // 2026-10-31：必须回显 stream，否则后台界面加载时拿不到该开关，
    // 保存时会把原本开启的流式写回 false（慢中转站会因此跑不通）。
    stream: config.stream === true,
    fallbackToRules: config.fallbackToRules !== false,
    outputMode: config.outputMode || 'json',
    pointAdvice: {
      enabled: config.pointAdvice?.enabled !== false,
      promptVersion: pickText(config.pointAdvice?.promptVersion) || getPrompt(getAdvicePromptId())?.version || '',
      cacheTtlSec: config.pointAdvice?.cacheTtlSec ?? 0,
    },
    rangeAdvice: {
      enabled: config.rangeAdvice?.enabled !== false,
      promptVersion: pickText(config.rangeAdvice?.promptVersion) || getPrompt(getAdvicePromptId())?.version || '',
      cacheTtlSec: config.rangeAdvice?.cacheTtlSec ?? 600,
    },
  };
}

export { DEFAULT_AI_ENGINE_CONFIG };
