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
  threshold: 5,
  thresholdMax: null,
  severity: 'medium',
  cooldownMinutes: 180,
  notifyMode: 'immediate',
  actionSuggestion: '建议核对竞品与本店价格策略，必要时进行小幅调价。',
};

const SYSTEM_RULE_SPECS = [
  {
    isSystem: true,
    name: '库存紧张（内置）',
    metric: 'low_stock_count',
    operator: 'gte',
    threshold: 1,
    thresholdMax: null,
    severity: 'high',
    cooldownMinutes: 120,
    notifyMode: 'immediate',
    actionSuggestion: '建议检查房态与放房策略，必要时调整渠道库存。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '连续3天售罄率≥90%（内置）',
    metric: 'consecutive_soldout_3d',
    operator: 'gte',
    threshold: 1,
    thresholdMax: null,
    severity: 'high',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '建议提前提价并拉长预售窗口，优化收益。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '周末涨价≥10%（内置）',
    metric: 'weekend_surge_pct',
    operator: 'gte',
    threshold: 10,
    thresholdMax: null,
    severity: 'medium',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '建议检查周末定价梯度与库存控制，避免错失收益。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '竞对价格低于我 5%（内置）',
    metric: 'competitor_price_below_mine',
    operator: 'gte',
    threshold: 5,
    thresholdMax: null,
    severity: 'medium',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '竞对对标房型已明显低于你，建议复核价格梯度或突出差异化卖点。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
  {
    isSystem: true,
    name: '竞对高售罄机会（内置）',
    metric: 'competitor_soldout_chance',
    operator: 'gte',
    threshold: 80,
    thresholdMax: null,
    severity: 'medium',
    cooldownMinutes: 360,
    notifyMode: 'immediate',
    actionSuggestion: '竞对即将满房且你的价格更低，这是接客窗口，可适当收窄折扣。',
    enabled: true,
    scope: 'global',
    hotelId: '',
  },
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
  for (const spec of SYSTEM_RULE_SPECS) {
    await AlertRule.findOneAndUpdate(
      { userId, isSystem: true, metric: spec.metric, scope: spec.scope },
      { $setOnInsert: { userId, ...spec } },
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
