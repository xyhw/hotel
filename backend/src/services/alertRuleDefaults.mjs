import AlertRule from '../models/AlertRule.mjs';
import User from '../models/User.mjs';
import { getPlanDefinition, resolveActivePlan } from './entitlements.mjs';

const DEFAULT_RULE_SPEC = {
  isSystem: false,
  name: '默认规则',
  description: '系统默认基础规则',
  enabled: true,
  scope: 'global',
  hotelId: '',
  metric: 'price_change_pct',
  operator: 'gte',
  threshold: 10,
  thresholdMax: null,
  severity: 'medium',
  cooldownMinutes: 180,
  notifyMode: 'immediate',
  actionSuggestion: '本店价格较昨日波动明显，建议核对渠道价与定价策略。',
};

const SYSTEM_RULE_SPECS = [
  {
    isSystem: true,
    name: '对手涨价了（内置）',
    metric: 'competitor_price_increase',
    operator: 'gte',
    threshold: 10,
    thresholdMax: null,
    severity: 'medium',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '商圈需求可能升温，建议检查本店价格与预订节奏，必要时跟涨或承接溢出客流。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '对手降价了（内置）',
    metric: 'competitor_price_decrease',
    operator: 'gte',
    threshold: 10,
    thresholdMax: null,
    severity: 'medium',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '先观察预订量与对手价格变化，避免因短期促销盲目跟价。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '对手快满房（内置）',
    metric: 'competitor_soldout_chance',
    operator: 'gte',
    threshold: 80,
    thresholdMax: null,
    severity: 'high',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '对手接近满房，建议立即复核本店可售房量与价格，承接可能外溢的订单。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '对手便宜过你（内置）',
    metric: 'competitor_price_below_mine',
    operator: 'gte',
    threshold: 30,
    thresholdMax: null,
    severity: 'medium',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '对手价格明显更低，建议核对房型与权益差异，不要仅凭价格盲目跟进。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '对手放房了（内置）',
    metric: 'competitor_stock_release',
    operator: 'eq',
    threshold: 1,
    thresholdMax: null,
    severity: 'high',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '对手售罄率明显回落，可能新增可售房量，建议检查本店转化与价格竞争力。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
];

const RETIRED_SYSTEM_METRICS = [
  'sold_out_rate', 'min_stock', 'low_stock_count',
  'consecutive_soldout_3d', 'weekend_surge_pct',
];


function matchDefaultRule(rule) {
  return (
    rule?.metric === DEFAULT_RULE_SPEC.metric
    && rule?.operator === DEFAULT_RULE_SPEC.operator
    && Number(rule?.threshold) === DEFAULT_RULE_SPEC.threshold
    && (rule?.scope || 'global') === DEFAULT_RULE_SPEC.scope
  );
}

// B2 计数门控的种子预算（纯函数，供测试）：剩余可启用名额 = 档位上限 - 当前已生效数。
// 非法/缺省上限视为不限（entitlements 层已保证正常值为 3/5/20 或后台合法覆盖）。
export function planSeedBudget(limit, enabledCount) {
  const cap = Number(limit);
  const max = Number.isFinite(cap) && cap >= 0 ? Math.floor(cap) : Infinity;
  const used = Math.max(0, Number(enabledCount) || 0);
  return Math.max(0, max - used);
}

// 系统预设保种：只补建缺失的规则，绝不回写已有规则的启停/阈值。
// 旧实现每次列表都会把 5 条系统规则整包 $set 回 enabled:true（用户禁用后"复活"），
// 与 B2 alertActiveRuleLimit 计数门控直接冲突，2026-10-08 套餐重设计 B2 中废除。
// 新建规则是否默认启用受 budget 约束；返回剩余预算供调用方继续分配。
export async function ensureSystemRules(userId, budget = Infinity) {
  await AlertRule.updateMany(
    { userId, isSystem: true, metric: { $in: RETIRED_SYSTEM_METRICS } },
    { $set: { enabled: false } }
  );
  for (const spec of SYSTEM_RULE_SPECS) {
    const exists = await AlertRule.findOne(
      { userId, isSystem: true, metric: spec.metric, scope: spec.scope }
    ).select('_id').lean();
    if (exists) continue;
    const enabled = budget > 0;
    if (enabled) budget -= 1;
    await AlertRule.create({ ...spec, userId, enabled });
  }
  return budget;
}

export async function ensureDefaultAlertRule(userId, enabledBudget = 0) {
  const namedDefault = await AlertRule.findOne({ userId, isSystem: false, name: DEFAULT_RULE_SPEC.name });
  if (namedDefault) return namedDefault;

  const legacySystem = await AlertRule.findOne({
    userId,
    isSystem: true,
    metric: DEFAULT_RULE_SPEC.metric,
    operator: DEFAULT_RULE_SPEC.operator,
    threshold: DEFAULT_RULE_SPEC.threshold,
    scope: DEFAULT_RULE_SPEC.scope,
  });

  if (legacySystem) {
    legacySystem.isSystem = false;
    legacySystem.name = DEFAULT_RULE_SPEC.name;
    legacySystem.description = DEFAULT_RULE_SPEC.description;
    legacySystem.enabled = legacySystem.enabled !== false;
    legacySystem.severity = legacySystem.severity || DEFAULT_RULE_SPEC.severity;
    legacySystem.cooldownMinutes = Number(legacySystem.cooldownMinutes || DEFAULT_RULE_SPEC.cooldownMinutes);
    legacySystem.notifyMode = legacySystem.notifyMode || DEFAULT_RULE_SPEC.notifyMode;
    legacySystem.actionSuggestion = legacySystem.actionSuggestion || DEFAULT_RULE_SPEC.actionSuggestion;
    await legacySystem.save();
    return legacySystem;
  }

  const sameCustom = await AlertRule.findOne({ userId, isSystem: false }).sort({ createdAt: 1 });
  if (sameCustom && matchDefaultRule(sameCustom)) return sameCustom;

  // B2 套餐重设计：种子默认规则受启用预算约束——预算不足时种子为停用态
  //（如 pro 出生即 5 条系统生效=满限，默认规则种子停用，用户可先停一条再启用）。
  return AlertRule.create({ userId, ...DEFAULT_RULE_SPEC, enabled: enabledBudget > 0 });
}

// B2 套餐化种子入口：按档位预算分配启用名额；未传 planDef 时自动按用户当前套餐读取
//（auth.mjs 等既有调用点无需改动即获得正确档位语义）。
export async function ensureBaselineAlertRules(userId, planDef) {
  let def = planDef;
  if (!def) {
    const user = await User.findById(userId).select('plan planExpiry');
    def = await getPlanDefinition(resolveActivePlan(user));
  }
  const enabledCount = await AlertRule.countDocuments({ userId, enabled: true });
  let budget = planSeedBudget(def?.alertActiveRuleLimit, enabledCount);
  budget = await ensureSystemRules(userId, budget);
  if (def?.alertCustomRuleEnabled === true) {
    await ensureDefaultAlertRule(userId, budget);
  }
}
