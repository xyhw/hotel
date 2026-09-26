import SystemConfig from '../models/SystemConfig.mjs';

export const PLAN_CODES = ['free', 'pro', 'enterprise', 'api'];

export const DEFAULT_PLAN_DEFINITIONS = [
  {
    code: 'free',
    name: '免费版',
    description: '基础试用',
    enabled: true,
    creditCostMonthly: 0,
    hotelLimit: 1,
    instantScrapeDailyLimit: 5,
    aiAdviceMonthlyLimit: 20,
    monitorIntervalMin: 120,
    stockFieldVisible: false,
    advancedAlertEnabled: false,
    multiChannelEnabled: false,
    competitorManageEnabled: false,
    competitorLimit: 3,
    compareAnalyticsEnabled: true,
    premiumCompareEnabled: false,
  },
  {
    code: 'pro',
    name: '专业版',
    description: '中小门店运营',
    enabled: true,
    creditCostMonthly: 99,
    hotelLimit: 5,
    instantScrapeDailyLimit: 50,
    aiAdviceMonthlyLimit: 200,
    monitorIntervalMin: 30,
    stockFieldVisible: true,
    advancedAlertEnabled: true,
    multiChannelEnabled: false,
    competitorManageEnabled: true,
    competitorLimit: 3,
    compareAnalyticsEnabled: true,
    premiumCompareEnabled: true,
  },
  {
    code: 'enterprise',
    name: '企业版',
    description: '连锁与集团',
    enabled: true,
    creditCostMonthly: 999,
    hotelLimit: 999,
    instantScrapeDailyLimit: 500,
    aiAdviceMonthlyLimit: 2000,
    monitorIntervalMin: 20,
    stockFieldVisible: true,
    advancedAlertEnabled: true,
    multiChannelEnabled: true,
    competitorManageEnabled: true,
    competitorLimit: 3,
    compareAnalyticsEnabled: true,
    premiumCompareEnabled: true,
  },
  {
    code: 'api',
    name: 'API版',
    description: '系统对接',
    enabled: true,
    creditCostMonthly: 0,
    hotelLimit: 999,
    instantScrapeDailyLimit: 1000,
    aiAdviceMonthlyLimit: 5000,
    monitorIntervalMin: 15,
    stockFieldVisible: true,
    advancedAlertEnabled: true,
    multiChannelEnabled: true,
    competitorManageEnabled: true,
    competitorLimit: 3,
    compareAnalyticsEnabled: true,
    premiumCompareEnabled: true,
  },
];

export async function getMonitorIntervalMinLimit() {
  const row = await SystemConfig.findOne({ key: 'monitor_interval_min_limit' }).lean();
  const n = Number(row?.value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 15;
}

// 合并套餐定义（默认值 + 后台保存覆盖）；导出供测试使用
export function mergePlanDefinition(base, saved = {}, minLimit = 15) {
  const monitorIntervalMinRaw = Number(saved?.monitorIntervalMin);
  const monitorIntervalMin = Number.isFinite(monitorIntervalMinRaw)
    ? Math.max(minLimit, Math.floor(monitorIntervalMinRaw))
    : base.monitorIntervalMin;

  return {
    code: base.code,
    name: String(saved?.name || base.name),
    description: String(saved?.description || base.description || ''),
    enabled: saved?.enabled !== false,
    creditCostMonthly: Number.isFinite(Number(saved?.creditCostMonthly)) ? Math.max(0, Math.floor(Number(saved.creditCostMonthly))) : base.creditCostMonthly,
    hotelLimit: Number.isFinite(Number(saved?.hotelLimit)) ? Math.max(1, Math.floor(Number(saved.hotelLimit))) : base.hotelLimit,
    instantScrapeDailyLimit: Number.isFinite(Number(saved?.instantScrapeDailyLimit)) ? Math.max(0, Math.floor(Number(saved.instantScrapeDailyLimit))) : base.instantScrapeDailyLimit,
    aiAdviceMonthlyLimit: Number.isFinite(Number(saved?.aiAdviceMonthlyLimit)) ? Math.max(0, Math.floor(Number(saved.aiAdviceMonthlyLimit))) : base.aiAdviceMonthlyLimit,
    monitorIntervalMin,
    stockFieldVisible: saved?.stockFieldVisible === undefined ? base.stockFieldVisible : saved.stockFieldVisible === true,
    advancedAlertEnabled: saved?.advancedAlertEnabled === undefined ? base.advancedAlertEnabled : saved.advancedAlertEnabled === true,
    multiChannelEnabled: saved?.multiChannelEnabled === undefined ? base.multiChannelEnabled : saved.multiChannelEnabled === true,
    competitorManageEnabled: saved?.competitorManageEnabled === undefined ? base.competitorManageEnabled : saved.competitorManageEnabled === true,
    competitorLimit: Number.isFinite(Number(saved?.competitorLimit)) && Number(saved.competitorLimit) >= 1 ? Math.floor(Number(saved.competitorLimit)) : base.competitorLimit,
    compareAnalyticsEnabled: saved?.compareAnalyticsEnabled === undefined ? base.compareAnalyticsEnabled : saved.compareAnalyticsEnabled === true,
    premiumCompareEnabled: saved?.premiumCompareEnabled === undefined ? base.premiumCompareEnabled : saved.premiumCompareEnabled === true,
  };
}

export async function getPlanDefinitions() {
  const [row, minLimit] = await Promise.all([
    SystemConfig.findOne({ key: 'admin.planDefinitions' }).lean(),
    getMonitorIntervalMinLimit(),
  ]);
  const saved = Array.isArray(row?.value) ? row.value : [];
  const byCode = new Map(saved.map((x) => [String(x?.code), x]));
  return DEFAULT_PLAN_DEFINITIONS.map((base) => mergePlanDefinition(base, byCode.get(base.code), minLimit));
}

export async function savePlanDefinitions(list) {
  await SystemConfig.findOneAndUpdate(
    { key: 'admin.planDefinitions' },
    { value: list },
    { upsert: true, new: true }
  );
}

export async function getPlanDefinitionsMap() {
  const plans = await getPlanDefinitions();
  return new Map(plans.map((plan) => [String(plan.code), plan]));
}

export async function getPlanDefinition(code = 'free') {
  const map = await getPlanDefinitionsMap();
  return map.get(String(code)) || map.get('free') || DEFAULT_PLAN_DEFINITIONS[0];
}

export async function getUserEntitlements(user) {
  const planCode = String(user?.plan || 'free');
  return getPlanDefinition(planCode);
}
