export const defaultSettings = {
  proPriceMonthly: 9900,
  enterprisePriceMonthly: 99900,
  freePlanLimit: 1,
  proPlanLimit: 10,
  enterprisePlanLimit: 50,
  scrapeInterval: 30,
  apiBaseUrl: 'http://localhost:3000/api',
  jwtExpireDays: 3,
  uiThemePreset: 'classic',
  'scraper.h5.delayMinMs': 1500,
  'scraper.h5.delayMaxMs': 4000,
  'scraper.h5.cooldownMs': 900000,
  'scraper.pc.delayMinMs': 3000,
  'scraper.pc.delayMaxMs': 7000,
  'scraper.pc.cooldownMs': 1800000,
  'scraper.browser.delayMinMs': 5000,
  'scraper.browser.delayMaxMs': 12000,
  'scraper.browser.cooldownMs': 600000,
  'scraper.scheduler.batchLimit': 3,
  'scraper.scheduler.jitterMinMs': 5000,
  'scraper.scheduler.jitterMaxMs': 25000,
  'scraper.scheduler.minRevisitMs': 1800000,
}

export const defaultMailConfig = {
  enabled: false,
  provider: 'postal',
  baseUrl: '',
  apiKey: '',
  apiKeySet: false,
  fromAddress: '',
  fromName: 'HotelRadar',
  frontendBaseUrl: '',
  passwordReset: { subject: 'HotelRadar 密码重置', html: '' },
  emailVerify: { subject: 'HotelRadar 邮箱验证', html: '' },
}

export const defaultAiAdvice = {
  enabled: false,
  provider: 'openai-compatible',
  model: '',
  baseUrl: '',
  apiKey: '',
  apiKeySet: false,
  temperature: 0.2,
  maxTokens: 800,
  timeoutMs: 8000,
  // 2026-11-01：与 H5 管理后台对齐 —— 流式开关 + 备选引擎列表
  stream: false,
  fallbacks: [],
  fallbackToRules: true,
  outputMode: 'json',
  pointAdvice: { enabled: true, promptVersion: 'v1', cacheTtlSec: 0 },
  rangeAdvice: { enabled: true, promptVersion: 'v1', cacheTtlSec: 600 },
}

export const defaultAiRule = {
  point: { soldOutHold: 50, gapVsNearbyUp: -8, gapVsNearbyDown: 10 },
  range: { holdOrUpSoldOutAvg: 50, holdOrUpTightRate: 50, weekendPremiumUp: 5, gapVsNearbyUp: -8 },
  explainers: { point: [], range: [] },
}

export function providerLabel(value) {
  if (value === 'claude') return 'Claude / Anthropic'
  if (value === 'gemini') return 'Gemini'
  return 'OpenAI Compatible'
}

export function formatTime(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('zh-CN')
}
