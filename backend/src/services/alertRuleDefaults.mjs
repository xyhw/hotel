import AlertRule from '../models/AlertRule.mjs';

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

export async function ensureSystemRules(userId) {
  await AlertRule.updateMany(
    { userId, isSystem: true, metric: { $in: RETIRED_SYSTEM_METRICS } },
    { $set: { enabled: false } }
  );
  for (const spec of SYSTEM_RULE_SPECS) {
    await AlertRule.findOneAndUpdate(
      { userId, isSystem: true, metric: spec.metric, scope: spec.scope },
      { $set: { ...spec, userId } },
      { upsert: true, new: true }
    );
  }
}

export async function ensureDefaultAlertRule(userId) {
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

  return AlertRule.create({ userId, ...DEFAULT_RULE_SPEC });
}

export async function ensureBaselineAlertRules(userId) {
  await ensureSystemRules(userId);
  await ensureDefaultAlertRule(userId);
}
