import dayjs from 'dayjs';
import AiAdviceFeedback from '../models/AiAdviceFeedback.mjs';

const SIGNAL_TO_WEIGHT_KEYS = {
  gapVsNearby: ['price_position', 'competition'],
  roomSpread: ['price_position'],
  tightRate: ['inventory_pressure'],
  soldOutAvg: ['inventory_pressure'],
  futureSoldOutAvg: ['inventory_pressure'],
  stockDropRate: ['inventory_pressure'],
  weekendPremium: ['weekend_window'],
  volatility: ['volatility'],
};

const SCOPE_CANDIDATE_SIGNALS = {
  today: ['soldOutAvg', 'gapVsNearby', 'roomSpread', 'volatility'],
  yesterday: ['soldOutAvg', 'gapVsNearby', 'roomSpread', 'volatility'],
  '7d': ['soldOutAvg', 'gapVsNearby', 'roomSpread', 'volatility'],
  future7d: ['futureSoldOutAvg', 'tightRate', 'weekendPremium', 'gapVsNearby', 'stockDropRate', 'volatility'],
};

function round(num, digits = 1) {
  const n = Number(num || 0);
  if (!Number.isFinite(n)) return 0;
  const base = 10 ** digits;
  return Math.round(n * base) / base;
}

function clamp(num, min, max) {
  return Math.min(max, Math.max(min, num));
}

export function normalizeAdviceFeedbackScope(scope = 'future7d') {
  return ['today', 'yesterday', '7d', 'future7d'].includes(String(scope)) ? String(scope) : 'future7d';
}

export function extractAdviceReasonSignals(advice = {}) {
  const refs = Array.isArray(advice?.sections?.references?.reasonSignals)
    ? advice.sections.references.reasonSignals
    : [];
  const actionSignals = Array.isArray(advice?.actionData?.reasonSignals)
    ? advice.actionData.reasonSignals
    : [];
  return [...new Set([...refs, ...actionSignals].map((x) => String(x || '').trim()).filter(Boolean))];
}

export function buildRulePatternKeys(reasonSignals = [], scope = 'future7d') {
  const normalizedScope = normalizeAdviceFeedbackScope(scope);
  const signals = [...new Set((reasonSignals || []).map((x) => String(x || '').trim()).filter(Boolean))].sort();
  if (!signals.length) return [];
  const keys = [`scope:${normalizedScope}:${signals.join('+')}`];
  if (signals.length >= 2) {
    for (let i = 0; i < signals.length; i += 1) {
      for (let j = i + 1; j < signals.length; j += 1) {
        keys.push(`pair:${normalizedScope}:${signals[i]}+${signals[j]}`);
      }
    }
  }
  return [...new Set(keys)];
}

export async function getFeedbackBundle({ userId, hotelId, scope = 'future7d' }) {
  const normalizedScope = normalizeAdviceFeedbackScope(scope);
  const [mine, agg] = await Promise.all([
    AiAdviceFeedback.findOne({ userId, hotelId, scope: normalizedScope }).lean(),
    AiAdviceFeedback.aggregate([
      { $match: { hotelId, scope: normalizedScope } },
      {
        $group: {
          _id: '$feedback',
          count: { $sum: 1 },
        }
      }
    ]),
  ]);

  const map = Object.fromEntries((agg || []).map((x) => [String(x._id), Number(x.count || 0)]));
  return {
    scope: normalizedScope,
    mine: mine ? {
      feedback: mine.feedback,
      note: mine.note || '',
      updatedAt: mine.updatedAt || null,
    } : null,
    summary: {
      like: Number(map.like || 0),
      dislike: Number(map.dislike || 0),
      total: Number(map.like || 0) + Number(map.dislike || 0),
    },
  };
}

export function getCandidateSignalsForScope(scope = 'future7d') {
  const normalizedScope = normalizeAdviceFeedbackScope(scope);
  return [...(SCOPE_CANDIDATE_SIGNALS[normalizedScope] || [])];
}

export async function getFeedbackSignalWeights({ scope = 'future7d', reasonSignals = [], hotelId = '', maxDays = 7 }) {
  const normalizedScope = normalizeAdviceFeedbackScope(scope);
  const signals = [...new Set((reasonSignals || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!signals.length) {
    return { scope: normalizedScope, signals: [], days: maxDays, hotelId: hotelId || '' };
  }

  const since = dayjs().subtract(Math.max(1, Number(maxDays) || 7), 'day').toDate();
  const baseQuery = {
    scope: normalizedScope,
    updatedAt: { $gte: since },
    reasonSignals: { $in: signals },
  };
  const [globalRows, hotelRows] = await Promise.all([
    AiAdviceFeedback.find(baseQuery, { feedback: 1, reasonSignals: 1, updatedAt: 1, createdAt: 1, hotelId: 1 }).lean(),
    hotelId
      ? AiAdviceFeedback.find({ ...baseQuery, hotelId }, { feedback: 1, reasonSignals: 1, updatedAt: 1, createdAt: 1, hotelId: 1 }).lean()
      : Promise.resolve([]),
  ]);

  const stats = new Map(signals.map((signal) => [signal, {
    signal,
    globalWeightedLike: 0,
    globalWeightedDislike: 0,
    globalWeightedTotal: 0,
    hotelWeightedLike: 0,
    hotelWeightedDislike: 0,
    hotelWeightedTotal: 0,
    weightedLike: 0,
    weightedDislike: 0,
    weightedTotal: 0,
    approvalRate: 0,
    multiplier: 1,
  }]));

  const now = Date.now();
  const applyRows = (rows, mode) => {
    for (const row of rows || []) {
      const ts = new Date(row?.updatedAt || row?.createdAt || now).getTime();
      const ageDays = Math.max(0, (now - ts) / 86_400_000);
      const decay = Math.exp(-ageDays / 3.5);
      const matchedSignals = [...new Set((row?.reasonSignals || []).map((x) => String(x || '').trim()).filter((x) => stats.has(x)))];
      for (const signal of matchedSignals) {
        const item = stats.get(signal);
        const prefix = mode === 'hotel' ? 'hotel' : 'global';
        item[`${prefix}WeightedTotal`] += decay;
        if (row?.feedback === 'like') item[`${prefix}WeightedLike`] += decay;
        if (row?.feedback === 'dislike') item[`${prefix}WeightedDislike`] += decay;
      }
    }
  };

  applyRows(globalRows, 'global');
  applyRows(hotelRows, 'hotel');

  const list = Array.from(stats.values()).map((item) => {
    const useHotelBlend = item.hotelWeightedTotal >= 1;
    const weightedLike = useHotelBlend ? (item.globalWeightedLike * 0.35 + item.hotelWeightedLike * 0.65) : item.globalWeightedLike;
    const weightedDislike = useHotelBlend ? (item.globalWeightedDislike * 0.35 + item.hotelWeightedDislike * 0.65) : item.globalWeightedDislike;
    const weightedTotal = useHotelBlend ? (item.globalWeightedTotal * 0.35 + item.hotelWeightedTotal * 0.65) : item.globalWeightedTotal;
    const approvalRate = weightedTotal > 0 ? Math.round((weightedLike / weightedTotal) * 100) : 0;
    let multiplier = 1;
    if (weightedTotal >= 1.5 && approvalRate <= 40) multiplier = 0.85;
    else if (weightedTotal >= 1.5 && approvalRate >= 70) multiplier = 1.12;
    return {
      signal: item.signal,
      globalWeightedLike: round(item.globalWeightedLike, 2),
      globalWeightedDislike: round(item.globalWeightedDislike, 2),
      globalWeightedTotal: round(item.globalWeightedTotal, 2),
      hotelWeightedLike: round(item.hotelWeightedLike, 2),
      hotelWeightedDislike: round(item.hotelWeightedDislike, 2),
      hotelWeightedTotal: round(item.hotelWeightedTotal, 2),
      weightedLike: round(weightedLike, 2),
      weightedDislike: round(weightedDislike, 2),
      weightedTotal: round(weightedTotal, 2),
      approvalRate,
      multiplier,
      hotelBlend: useHotelBlend,
      weightKeys: SIGNAL_TO_WEIGHT_KEYS[item.signal] || [],
    };
  });

  return {
    scope: normalizedScope,
    hotelId: hotelId || '',
    days: maxDays,
    signals: list,
  };
}

export function getDynamicThresholds(scope = 'future7d', signalWeights = null) {
  const normalizedScope = normalizeAdviceFeedbackScope(scope);
  const signalMap = new Map((Array.isArray(signalWeights?.signals) ? signalWeights.signals : []).map((x) => [x.signal, Number(x.multiplier || 1)]));
  const pick = (signal, fallback = 1) => signalMap.has(signal) ? signalMap.get(signal) : fallback;
  const lower = (base, signal, step = 0.12, minFactor = 0.78) => round(base * clamp(1 - ((pick(signal) - 1) * step / 0.12), minFactor, 1.25), 1);
  const higher = (base, signal, step = 0.12, maxFactor = 1.22) => round(base * clamp(1 + ((pick(signal) - 1) * step / 0.12), 0.78, maxFactor), 1);

  if (normalizedScope === 'future7d') {
    return {
      scope: normalizedScope,
      holdOrUpSoldOutAvg: lower(50, 'futureSoldOutAvg'),
      holdOrUpTightRate: lower(50, 'tightRate'),
      weekendPremiumUp: lower(5, 'weekendPremium'),
      gapVsNearbyUp: higher(-8, 'gapVsNearby'),
    };
  }

  return {
    scope: normalizedScope,
    soldOutHold: lower(50, 'soldOutAvg'),
    gapVsNearbyUp: higher(-8, 'gapVsNearby'),
    gapVsNearbyDown: lower(10, 'gapVsNearby'),
  };
}

export function buildThresholdSnapshot(scope = 'future7d', signalWeights = null) {
  const current = getDynamicThresholds(scope, signalWeights);
  const baseline = getDynamicThresholds(scope, { signals: [] });
  const keys = [...new Set([...Object.keys(current || {}), ...Object.keys(baseline || {})])].filter((key) => key !== 'scope');
  return keys.map((key) => ({
    key,
    baseline: baseline?.[key] ?? null,
    current: current?.[key] ?? null,
    drift: (baseline?.[key] != null && current?.[key] != null) ? round(Number(current[key]) - Number(baseline[key]), 2) : null,
  }));
}

export function applyFeedbackSignalToAdvice(advice = {}, { feedbackSummary = {}, signalWeights = null } = {}) {
  if (!advice || typeof advice !== 'object') return advice;

  const like = Number(feedbackSummary?.like || 0);
  const dislike = Number(feedbackSummary?.dislike || 0);
  const total = like + dislike;
  const approvalRate = total > 0 ? Math.round((like / total) * 100) : 0;

  const sections = {
    basis: Array.isArray(advice?.sections?.basis) ? [...advice.sections.basis] : [],
    actions: Array.isArray(advice?.sections?.actions) ? [...advice.sections.actions] : [],
    risks: Array.isArray(advice?.sections?.risks) ? [...advice.sections.risks] : [],
    weights: Array.isArray(advice?.sections?.weights) ? advice.sections.weights.map((x) => ({ ...x })) : [],
    futureCalendar: Array.isArray(advice?.sections?.futureCalendar) ? [...advice.sections.futureCalendar] : [],
    references: { ...(advice?.sections?.references || {}) },
  };

  if (total >= 3 && approvalRate >= 70) {
    sections.basis.push(`同类建议近期认可度 ${approvalRate}%（${like}/${total}），可优先参考。`);
  }
  if (total >= 3 && approvalRate <= 40) {
    sections.risks.push(`同类建议近期不认可偏多（认可率 ${approvalRate}%），执行前建议人工复核。`);
    sections.actions.push({ title: '反馈回看', desc: '近期同类建议被打回较多，建议结合人工经验或活动信息再决定。' });
  }

  const signalList = Array.isArray(signalWeights?.signals) ? signalWeights.signals : [];
  const lowSignals = signalList.filter((x) => x.weightedTotal >= 1.5 && x.multiplier < 1).sort((a, b) => a.approvalRate - b.approvalRate || b.weightedTotal - a.weightedTotal);
  const highSignals = signalList.filter((x) => x.weightedTotal >= 1.5 && x.multiplier > 1).sort((a, b) => b.approvalRate - a.approvalRate || b.weightedTotal - a.weightedTotal);

  if (sections.weights.length && signalList.length) {
    for (const weight of sections.weights) {
      const related = signalList.filter((signal) => Array.isArray(signal.weightKeys) && signal.weightKeys.includes(weight.key));
      if (!related.length) continue;
      const avgMultiplier = related.reduce((sum, x) => sum + Number(x.multiplier || 1), 0) / related.length;
      weight.feedbackMultiplier = round(avgMultiplier, 2);
      weight.score = Math.round(clamp(Number(weight.score || 0) * avgMultiplier, 0, 100));
      weight.weightedScore = round(Number(weight.weight || 0) * Number(weight.score || 0), 1);
      weight.feedbackSignals = related.map((x) => x.signal);
    }
  }

  if (highSignals.length) {
    sections.basis.push(`近7天高命中信号：${highSignals.slice(0, 2).map((x) => `${x.signal}(${x.approvalRate}%)`).join('，')}。`);
  }
  if (lowSignals.length) {
    sections.risks.push(`近7天易误判信号：${lowSignals.slice(0, 2).map((x) => `${x.signal}(${x.approvalRate}%)`).join('，')}。`);
  }

  const confidenceDelta = signalList.length
    ? clamp(Math.round(signalList.reduce((sum, x) => sum + ((Number(x.multiplier || 1) - 1) * 18), 0)), -12, 12)
    : 0;

  const confidence = Number.isFinite(Number(advice?.confidence))
    ? clamp(Math.round(Number(advice.confidence) + confidenceDelta), 30, 99)
    : advice?.confidence;

  const priorityScore = Number.isFinite(Number(advice?.priorityScore))
    ? clamp(Math.round(Number(advice.priorityScore) + confidenceDelta * 0.6), 30, 99)
    : advice?.priorityScore;

  sections.references.feedbackSignal = { like, dislike, total, approvalRate };
  sections.references.signalWeights = signalList;

  return {
    ...advice,
    sections,
    confidence,
    confidenceText: Number.isFinite(Number(confidence)) ? `${confidence}/100` : advice?.confidenceText,
    priorityScore,
    feedbackMeta: {
      like,
      dislike,
      total,
      approvalRate,
      signalWeights: signalList,
      lowSignals: lowSignals.slice(0, 3).map((x) => ({ signal: x.signal, approvalRate: x.approvalRate, weightedTotal: x.weightedTotal })),
      highSignals: highSignals.slice(0, 3).map((x) => ({ signal: x.signal, approvalRate: x.approvalRate, weightedTotal: x.weightedTotal })),
      confidenceDelta,
    },
    normalizedMeta: {
      confidence: Number.isFinite(Number(confidence)) ? Number(confidence) : null,
      priorityScore: Number.isFinite(Number(priorityScore)) ? Number(priorityScore) : null,
      level: advice?.level || advice?.actionData?.level || '',
      scope: advice?.scope || '',
    },
  };
}
