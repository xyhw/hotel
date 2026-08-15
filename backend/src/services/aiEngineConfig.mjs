import SystemConfig from '../models/SystemConfig.mjs';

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
  pointAdvice: {
    enabled: true,
    promptVersion: 'v1',
    cacheTtlSec: 0,
  },
  rangeAdvice: {
    enabled: true,
    promptVersion: 'v1',
    cacheTtlSec: 600,
  },
};

function normalizeSubConfig(input = {}, defaults = {}) {
  return {
    enabled: input?.enabled === undefined ? defaults.enabled !== false : input.enabled === true,
    promptVersion: pickText(input?.promptVersion) || defaults.promptVersion || 'v1',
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
    fallbackToRules: input?.fallbackToRules !== false,
    outputMode: pickText(input?.outputMode) || DEFAULT_AI_ENGINE_CONFIG.outputMode,
    pointAdvice: normalizeSubConfig(input?.pointAdvice, DEFAULT_AI_ENGINE_CONFIG.pointAdvice),
    rangeAdvice: normalizeSubConfig(input?.rangeAdvice, DEFAULT_AI_ENGINE_CONFIG.rangeAdvice),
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
    fallbackToRules: value.fallbackToRules,
    outputMode: value.outputMode,
    pointAdvice: value.pointAdvice,
    rangeAdvice: value.rangeAdvice,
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
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    timeoutMs: config.timeoutMs,
    fallbackToRules: config.fallbackToRules !== false,
    outputMode: config.outputMode || 'json',
    pointAdvice: {
      enabled: config.pointAdvice?.enabled !== false,
      promptVersion: config.pointAdvice?.promptVersion || 'v1',
      cacheTtlSec: config.pointAdvice?.cacheTtlSec ?? 0,
    },
    rangeAdvice: {
      enabled: config.rangeAdvice?.enabled !== false,
      promptVersion: config.rangeAdvice?.promptVersion || 'v1',
      cacheTtlSec: config.rangeAdvice?.cacheTtlSec ?? 600,
    },
  };
}

export { DEFAULT_AI_ENGINE_CONFIG };
