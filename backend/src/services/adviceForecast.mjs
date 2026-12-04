// src/services/adviceForecast.mjs
// AI 建议预测引擎（2026-10-30）
//
// 为什么单独成模块：现有 adviceCore 全是「描述现状」的信号（当前价差、当前售罄率），
// 决策参谋真正该给的是「接下来会怎样」。本模块只做有数据支撑的预测，明确拒绝编造。
//
// 三层能力边界（与用户确认）：
//   第1层 价格预测  — 数据齐备：本店日历价 / 周几规律 / 市场趋势
//   第2层 竞对反应  — 数据齐备：competitorProfiles.followRate 加权
//   第3层 需求与收益 — 缺订单/成交数据，恒为 null，绝不编造
import dayjs from 'dayjs';

const DOW_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 波动率到价格区间的映射：下限 2%、上限 12%，避免给出过窄或过宽的假精确区间 */
const BAND_MIN_PCT = 2;
const BAND_MAX_PCT = 12;

/** 日历价来源的区间上限：价格已经公开挂出，不确定性只来自「到店前会不会被改」 */
const CALENDAR_BAND_PCT = 3;

/** 趋势外推的保守系数：不能把 7 天涨幅线性放大到 7 天之后 */
const TREND_DAMPING = 0.4;

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function toPrice(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 逐日价格预测。
 * 优先级：本店日历价（自己系统的需求预期最可信）> 周几规律 > 市场趋势 > 保持当前价。
 */
function forecastPrices({
  todayPrice,
  today,
  horizonDays,
  futurePrices = [],
  dowProfile = [],
  marketTrendPct = null,
  volatility = null,
}) {
  const price = [];
  if (!toPrice(todayPrice)) return price;

  const base = toPrice(todayPrice);
  // 日历价按日期索引（本店未来 7 天挂价）
  const calendarByDate = new Map();
  for (const row of futurePrices) {
    const p = toPrice(row?.minPrice);
    const d = String(row?.date || '').trim();
    if (p && d) calendarByDate.set(d, p);
  }
  const dowByDow = new Map();
  for (const row of dowProfile) {
    const dow = Number(row?.dow);
    if (Number.isFinite(dow)) dowByDow.set(dow, row);
  }

  const bandPct = clamp(Number.isFinite(Number(volatility)) ? Number(volatility) : 5, BAND_MIN_PCT, BAND_MAX_PCT);

  const baseDate = today ? dayjs(today) : dayjs();
  for (let i = 1; i <= Math.max(1, Number(horizonDays) || 7); i++) {
    const date = baseDate.add(i, 'day').format('YYYY-MM-DD');
    const dow = new Date(`${date}T12:00:00`).getDay();
    const dowLabel = DOW_LABELS[dow];

    let mid = null;
    let source = '';
    let basis = '';

    const calendarPrice = calendarByDate.get(date);
    if (calendarPrice) {
      mid = Math.round(calendarPrice);
      source = 'calendar';
      basis = `本店日历已挂 ¥${mid}`;
    } else {
      const dowRow = dowByDow.get(dow);
      const dowDev = Number(dowRow?.devPct);
      if (Number.isFinite(dowDev) && Math.abs(dowDev) >= 8) {
        mid = Math.round(base * (1 + dowDev / 100));
        source = 'dow';
        basis = `${dowLabel}历史${dowDev > 0 ? '溢价' : '折价'} ${Math.abs(dowDev)}%（${dowRow?.samples ?? 0} 个样本）`;
      } else if (marketTrendPct != null && Number.isFinite(Number(marketTrendPct))) {
        const damped = Number(marketTrendPct) * TREND_DAMPING;
        mid = Math.round(base * (1 + damped / 100));
        source = 'trend';
        basis = `近期市场趋势 ${Number(marketTrendPct)}%（已保守打折外推）`;
      } else {
        mid = Math.round(base);
        source = 'flat';
        basis = '无历史规律与趋势信号，按当前价平移';
      }
    }

    const bandForSource = source === 'calendar' ? Math.min(bandPct, CALENDAR_BAND_PCT) : bandPct;
    price.push({
      date,
      dowLabel,
      mid,
      low: Math.round(mid * (1 - bandForSource / 100)),
      high: Math.round(mid * (1 + bandForSource / 100)),
      source,
      basis,
    });
  }
  return price;
}

/**
 * 竞对反应预测：我调价后，用户配置的竞对有多大概率同向跟进。
 * 只在 direction 为 up/down 时预测；hold 无调价就无跟进。
 */
function forecastCompetitorReaction(competitorProfiles = [], direction = '') {
  if (!['up', 'down'].includes(direction)) return null;
  const rows = (Array.isArray(competitorProfiles) ? competitorProfiles : [])
    .filter((p) => p?.followRate != null && Number.isFinite(Number(p.followRate)));
  if (!rows.length) return null;

  let weightSum = 0;
  let rateSum = 0;
  for (const p of rows) {
    const weight = Math.max(1, Number(p?.days) || 1);
    weightSum += weight;
    rateSum += Number(p.followRate) * weight;
  }
  const weightedRate = Math.round(rateSum / weightSum);

  const followers = rows
    .filter((p) => Number(p.followRate) >= 70)
    .map((p) => ({ name: p?.name || '', followRate: Math.round(Number(p.followRate)) }))
    .slice(0, 3);

  return {
    direction,
    followProbability: clamp(weightedRate, 0, 100) / 100,
    followers,
    basis: `${rows.length} 家有跟价样本，加权跟${direction === 'up' ? '涨' : '跌'}率 ${weightedRate}%`,
  };
}

/** 数据缺口清单：明确告诉用户哪些预测做不了，而不是用模糊话术掩盖 */
function collectDataGaps({ selfHistory, competitorProfiles, price }) {
  const gaps = ['无订单进度', '无成交价'];
  const uniqueDays = new Set(
    (Array.isArray(selfHistory) ? selfHistory : []).map((r) => String(r?.date || '')).filter(Boolean),
  ).size;
  if (uniqueDays < 14) gaps.push(`历史样本仅 ${uniqueDays} 天，规律可信度有限`);
  const profiles = Array.isArray(competitorProfiles) ? competitorProfiles : [];
  if (!profiles.some((p) => p?.followRate != null && Number.isFinite(Number(p.followRate)))) {
    gaps.push('竞对跟价样本不足');
  }
  if (price.length && price.every((p) => p.source !== 'calendar')) {
    gaps.push('未来日历价缺失');
  }
  return gaps;
}

/** 置信度：由数据丰富度决定，上限 0.9（不宣称全知） */
function computeConfidence({ price, selfHistory, competitor, calendarHits }) {
  let c = 0.4;
  if (price.length) c += 0.1;
  if (price.length && calendarHits >= Math.ceil(price.length / 2)) c += 0.2;
  if (price.some((p) => p.source === 'dow')) c += 0.15;
  const uniqueDays = new Set(
    (Array.isArray(selfHistory) ? selfHistory : []).map((r) => String(r?.date || '')).filter(Boolean),
  ).size;
  if (uniqueDays >= 14) c += 0.1;
  if (competitor) c += 0.05;
  return Math.round(Math.min(0.9, c) * 100) / 100;
}

/**
 * 构建预测结果。
 * @returns {{
 *   price: Array<{date,dowLabel,mid,low,high,source,basis}>,
 *   competitor: null | {direction,followProbability,followers,basis},
 *   demand: null,
 *   confidence: number,
 *   dataGaps: string[],
 * }}
 */
export function buildAdviceForecast({
  todayPrice = null,
  today = null,
  horizonDays = 7,
  futurePrices = [],
  selfHistory = [],
  dowProfile = [],
  marketTrendPct = null,
  volatility = null,
  direction = '',
  competitorProfiles = [],
} = {}) {
  const price = forecastPrices({
    todayPrice,
    today,
    horizonDays,
    futurePrices,
    dowProfile,
    marketTrendPct,
    volatility,
  });

  const competitor = forecastCompetitorReaction(competitorProfiles, direction);
  const calendarHits = price.filter((p) => p.source === 'calendar').length;
  const dataGaps = collectDataGaps({ selfHistory, competitorProfiles, price });

  return {
    price,
    competitor,
    // 第 3 层：需求/收益预测需要已订量、可售间夜、成交价，当前链路拿不到。
    // 明确置 null，让 AI 与前端都知道「这块还没有」，而不是给出编造的置信数字。
    demand: null,
    confidence: computeConfidence({ price, selfHistory, competitor, calendarHits }),
    dataGaps,
  };
}

export default { buildAdviceForecast };
