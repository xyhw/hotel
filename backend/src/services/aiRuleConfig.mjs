import SystemConfig from '../models/SystemConfig.mjs';

function pickNumber(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export const DEFAULT_AI_RULE_CONFIG = {
  point: {
    soldOutHold: 50,
    gapVsNearbyUp: -8,
    gapVsNearbyDown: 10,
  },
  range: {
    holdOrUpSoldOutAvg: 50,
    holdOrUpTightRate: 50,
    weekendPremiumUp: 5,
    gapVsNearbyUp: -8,
  },
  // v2 M4：竞对动态修正阈值（adviceCore 消费 compareSignals 的判定参数）
  competition: {
    opportunityMinCount: 1,
    collectiveDropMinCount: 2,
    undercutHoldEnabled: true,
  },
};

function pickBool(v, fallback) {
  return typeof v === 'boolean' ? v : fallback;
}

export function normalizeAiRuleConfig(input = {}) {
  return {
    point: {
      soldOutHold: pickNumber(input?.point?.soldOutHold, DEFAULT_AI_RULE_CONFIG.point.soldOutHold),
      gapVsNearbyUp: pickNumber(input?.point?.gapVsNearbyUp, DEFAULT_AI_RULE_CONFIG.point.gapVsNearbyUp),
      gapVsNearbyDown: pickNumber(input?.point?.gapVsNearbyDown, DEFAULT_AI_RULE_CONFIG.point.gapVsNearbyDown),
    },
    range: {
      holdOrUpSoldOutAvg: pickNumber(input?.range?.holdOrUpSoldOutAvg, DEFAULT_AI_RULE_CONFIG.range.holdOrUpSoldOutAvg),
      holdOrUpTightRate: pickNumber(input?.range?.holdOrUpTightRate, DEFAULT_AI_RULE_CONFIG.range.holdOrUpTightRate),
      weekendPremiumUp: pickNumber(input?.range?.weekendPremiumUp, DEFAULT_AI_RULE_CONFIG.range.weekendPremiumUp),
      gapVsNearbyUp: pickNumber(input?.range?.gapVsNearbyUp, DEFAULT_AI_RULE_CONFIG.range.gapVsNearbyUp),
    },
    competition: {
      opportunityMinCount: pickNumber(input?.competition?.opportunityMinCount, DEFAULT_AI_RULE_CONFIG.competition.opportunityMinCount),
      collectiveDropMinCount: pickNumber(input?.competition?.collectiveDropMinCount, DEFAULT_AI_RULE_CONFIG.competition.collectiveDropMinCount),
      undercutHoldEnabled: pickBool(input?.competition?.undercutHoldEnabled, DEFAULT_AI_RULE_CONFIG.competition.undercutHoldEnabled),
    },
  };
}

export async function getAiRuleConfig() {
  const row = await SystemConfig.findOne({ key: 'aiAdvice.ruleConfig' }).lean();
  return normalizeAiRuleConfig(row?.value || {});
}

export async function saveAiRuleConfig(input = {}) {
  const existing = await getAiRuleConfig();
  const merged = normalizeAiRuleConfig({
    ...existing,
    ...input,
    point: { ...existing.point, ...(input?.point || {}) },
    range: { ...existing.range, ...(input?.range || {}) },
    competition: { ...existing.competition, ...(input?.competition || {}) },
  });

  await SystemConfig.findOneAndUpdate(
    { key: 'aiAdvice.ruleConfig' },
    { value: merged },
    { upsert: true, new: true }
  );

  return merged;
}

export function toAiRuleAdminDto(config) {
  const normalized = normalizeAiRuleConfig(config);
  return {
    point: normalized.point,
    range: normalized.range,
    explainers: {
      point: [
        { key: 'soldOutHold', label: '售罄率保库存阈值', effect: '达到该值后，倾向于收紧折扣、优先保库存。' },
        { key: 'gapVsNearbyUp', label: '低于竞圈提价阈值', effect: '低于竞争圈达到该值后，倾向于小步提价。' },
        { key: 'gapVsNearbyDown', label: '高于竞圈回调阈值', effect: '高于竞争圈达到该值后，倾向于回调高价房型。' },
      ],
      range: [
        { key: 'holdOrUpSoldOutAvg', label: '未来售罄率控库存阈值', effect: '达到该值后，未来7天建议更偏控库存/保价。' },
        { key: 'holdOrUpTightRate', label: '库存紧张率阈值', effect: '达到该值后，建议更偏控房和保收益。' },
        { key: 'weekendPremiumUp', label: '周末溢价提价阈值', effect: '周末溢价超过该值后，建议拆开周末与工作日策略。' },
        { key: 'gapVsNearbyUp', label: '未来7天低于竞圈提价阈值', effect: '低于竞争圈达到该值后，建议有一定上探空间。' },
      ],
    },
  };
}
