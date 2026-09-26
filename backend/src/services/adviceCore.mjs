/**
 * adviceCore.mjs - 统一 AI 建议信号计算与建议构建核心模块
 * 
 * 目的：消除 monitor.mjs 与 aiAdvice.mjs 之间的信号计算口径分叉
 * 
 * 提供能力：
 * - extractSignalsFromRecords: 从 time-series records 提取信号（point/today/yesterday/7d）
 * - extractSignalsFromFuturePrices: 从 futurePrices 提取信号（future7d）
 * - buildRangeAdviceCore: 统一的 range advice 构建逻辑
 * - buildPointAdviceCore: 统一的 point advice 构建逻辑
 */

import dayjs from 'dayjs';

// ========== 工具函数 ==========

function round(num, digits = 1) {
  const n = Number(num || 0);
  if (!Number.isFinite(n)) return 0;
  const base = 10 ** digits;
  return Math.round(n * base) / base;
}


// ========== 信号提取：从 records 提取（point/today/yesterday/7d）==========

/**
 * 从 time-series records 提取信号
 * @param {Array} records - 时间序列记录（最新在前）
 * @returns {Object} 信号对象
 */
export function extractSignalsFromRecords(records = []) {
  if (!Array.isArray(records) || !records.length) {
    return {
      prices: [],
      soldOutRates: [],
      roomPoints: [],
      nearbyPoints: [],
      avgPrice: 0,
      soldOutAvg: 0,
      delta: 0,
      roomSpread: 0,
      volatility: 0,
      gapVsNearby: 0,
      nearbyAvg: 0,
      sampleCount: 0,
    };
  }

  const prices = records.map(r => Number(r.minPrice || 0)).filter(v => v > 0);
  const soldOutRates = records.map(r => Number(r.soldOutRate || 0)).filter(v => Number.isFinite(v));
  const roomPoints = records.flatMap(r => (r.rooms || []).map(x => Number(x.minPrice || 0))).filter(v => v > 0);
  const nearbyPoints = records.flatMap(r => (r.nearby || []).map(n => Number(n.minPrice || 0))).filter(v => v > 0);

  if (!prices.length) {
    return {
      prices,
      soldOutRates,
      roomPoints,
      nearbyPoints,
      avgPrice: 0,
      soldOutAvg: 0,
      delta: 0,
      roomSpread: 0,
      volatility: 0,
      gapVsNearby: 0,
      nearbyAvg: 0,
      sampleCount: 0,
    };
  }

  const first = prices[0];
  const last = prices[prices.length - 1];
  const avgPrice = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
  const delta = first > 0 ? ((last - first) / first) * 100 : 0;

  const soldOutAvg = soldOutRates.length
    ? Math.round(soldOutRates.reduce((a, b) => a + b, 0) / soldOutRates.length)
    : 0;

  const roomMin = roomPoints.length ? Math.min(...roomPoints) : 0;
  const roomMax = roomPoints.length ? Math.max(...roomPoints) : 0;
  const roomSpread = roomMin > 0 ? Math.round(((roomMax - roomMin) / roomMin) * 100) : 0;

  // 波动率
  const variance = prices.reduce((s, v) => s + Math.pow(v - avgPrice, 2), 0) / prices.length;
  const std = Math.sqrt(variance);
  const volatility = avgPrice > 0 ? (std / avgPrice) * 100 : 0;

  const nearbyAvg = nearbyPoints.length
    ? Math.round(nearbyPoints.reduce((a, b) => a + b, 0) / nearbyPoints.length)
    : 0;
  const gapVsNearby = nearbyAvg > 0 ? Math.round(((avgPrice - nearbyAvg) / nearbyAvg) * 100) : 0;

  return {
    prices,
    soldOutRates,
    roomPoints,
    nearbyPoints,
    avgPrice,
    soldOutAvg,
    delta,
    roomSpread,
    volatility,
    gapVsNearby,
    nearbyAvg,
    sampleCount: prices.length,
  };
}

// ========== 信号提取：从 futurePrices 提取（future7d）==========

/**
 * 从 futurePrices 提取信号
 * @param {Array} futurePrices - 远期价格数据
 * @param {Array} records - 最新时间点采集记录（用于当前库存/周边）
 * @returns {Object} 信号对象
 */
export function extractSignalsFromFuturePrices(futurePrices = [], records = []) {
  if (!Array.isArray(futurePrices) || !futurePrices.length) {
    return {
      avgPrices: [],
      avgPrice: 0,
      delta: 0,
      roomSpread: 0,
      volatility: 0,
      weekendPremium: 0,
      tightRate: 0,
      futureStockAvg: null,
      stockDropRate: null,
      futureSoldOutAvg: null,
      gapVsNearby: 0,
      nearbyAvg: 0,
      sampleCount: 0,
    };
  }

  const avgPrices = futurePrices.map(x => Number(x.avgPrice || 0)).filter(v => v > 0);
  const roomPoints = futurePrices.flatMap(x => (x.rooms || []).map(r => Number(r.minPrice || 0))).filter(v => v > 0);
  const dayStocks = futurePrices.map(x => Number(x.totalAvailableRooms)).filter(v => Number.isFinite(v) && v >= 0);
  const daySoldOutRates = futurePrices.map(x => Number(x.soldOutRate)).filter(v => Number.isFinite(v) && v >= 0);

  if (!avgPrices.length) {
    return {
      avgPrices: [],
      avgPrice: 0,
      delta: 0,
      roomSpread: 0,
      volatility: 0,
      weekendPremium: 0,
      tightRate: 0,
      futureStockAvg: null,
      stockDropRate: null,
      futureSoldOutAvg: null,
      gapVsNearby: 0,
      nearbyAvg: 0,
      sampleCount: 0,
    };
  }

  const first = avgPrices[0];
  const last = avgPrices[avgPrices.length - 1];
  const avgPrice = Math.round(avgPrices.reduce((a, b) => a + b, 0) / avgPrices.length);
  const delta = first > 0 ? ((last - first) / first) * 100 : 0;

  const roomMin = roomPoints.length ? Math.min(...roomPoints) : 0;
  const roomMax = roomPoints.length ? Math.max(...roomPoints) : 0;
  const roomSpread = roomMin > 0 ? Math.round(((roomMax - roomMin) / roomMin) * 100) : 0;

  // 波动率
  const variance = avgPrices.reduce((s, v) => s + Math.pow(v - avgPrice, 2), 0) / avgPrices.length;
  const std = Math.sqrt(variance);
  const volatility = avgPrice > 0 ? (std / avgPrice) * 100 : 0;

  // 周末溢价
  const weekend = [];
  const weekday = [];
  for (const d of futurePrices) {
    const p = Number(d.avgPrice || 0);
    if (p <= 0) continue;
    const dow = dayjs(d.date).day();
    if (dow === 0 || dow === 6) weekend.push(p);
    else weekday.push(p);
  }
  const weekendAvg = weekend.length ? Math.round(weekend.reduce((a, b) => a + b, 0) / weekend.length) : 0;
  const weekdayAvg = weekday.length ? Math.round(weekday.reduce((a, b) => a + b, 0) / weekday.length) : 0;
  const weekendPremium = weekdayAvg > 0 ? Math.round(((weekendAvg - weekdayAvg) / weekdayAvg) * 100) : 0;

  // 当前库存紧张度（用最新记录）
  const latestSnapshot = records[0] || {};
  const stockRows = (latestSnapshot.rooms || []).filter(r => Number.isFinite(Number(r.stock)));
  const tightRate = stockRows.length
    ? Math.round((stockRows.filter(r => Number(r.stock) <= 2).length / stockRows.length) * 100)
    : 0;

  // 周边价格对比
  const nearbyPrices = (latestSnapshot.nearby || []).map(n => Number(n.minPrice || 0)).filter(v => v > 0);
  const nearbyAvg = nearbyPrices.length
    ? Math.round(nearbyPrices.reduce((a, b) => a + b, 0) / nearbyPrices.length)
    : 0;
  const gapVsNearby = nearbyAvg > 0 ? Math.round(((avgPrice - nearbyAvg) / nearbyAvg) * 100) : 0;

  // 未来库存趋势
  const futureStockAvg = dayStocks.length
    ? Math.round(dayStocks.reduce((a, b) => a + b, 0) / dayStocks.length)
    : null;
  const stockDropRate = dayStocks.length >= 2 && dayStocks[0] > 0
    ? Math.round(((dayStocks[0] - dayStocks[dayStocks.length - 1]) / dayStocks[0]) * 100)
    : null;
  const futureSoldOutAvg = daySoldOutRates.length
    ? Math.round(daySoldOutRates.reduce((a, b) => a + b, 0) / daySoldOutRates.length)
    : null;

  return {
    avgPrices,
    avgPrice,
    delta,
    roomSpread,
    volatility,
    weekendPremium,
    tightRate,
    futureStockAvg,
    stockDropRate,
    futureSoldOutAvg,
    gapVsNearby,
    nearbyAvg,
    sampleCount: avgPrices.length,
  };
}

// ========== 竞对动态修正（v2 M4）：主店信号优先，竞对修正仅作用于中性/未命中场景 ==========

/**
 * 用 compareSignals 修正建议方向与文案；返回 { actionData, summaryExtra }
 * 优先级：主店信号 > 机会窗口 > 集体降价 > 被超车谨慎
 */
export function applyCompareSignalsToAction(baseActionData, compareSignals, competitionConfig = {}) {
  if (!compareSignals || typeof compareSignals !== 'object') {
    return { actionData: baseActionData, summaryExtra: '' };
  }
  const opportunityMinCount = Number(competitionConfig?.opportunityMinCount) >= 0 ? Number(competitionConfig.opportunityMinCount) : 1;
  const collectiveDropMinCount = Number(competitionConfig?.collectiveDropMinCount) >= 0 ? Number(competitionConfig.collectiveDropMinCount) : 2;
  const undercutHoldEnabled = competitionConfig?.undercutHoldEnabled !== false;

  const actionData = { ...baseActionData, reasonSignals: [...(baseActionData.reasonSignals || [])] };
  let summaryExtra = '';
  const dir = actionData.direction;

  // 主店信号已命中强判定（hold_or_up / up / down）时，仅文案补充，不改方向、不叠信号标签
  // （reasonSignals 会喂给反馈权重学习，主店命中时叠竞对标签会污染学习信号）
  const primaryHit = dir === 'hold_or_up' || dir === 'up' || dir === 'down';

  if (Number(compareSignals.opportunityCount) >= opportunityMinCount && opportunityMinCount > 0) {
    if (!primaryHit) {
      actionData.direction = 'up';
      actionData.level = actionData.level === 'high' ? 'high' : 'medium';
      actionData.adjustPercent = 3;
      actionData.inventoryAction = '稳库存';
      if (!actionData.reasonSignals.includes('compareOpportunity')) actionData.reasonSignals.push('compareOpportunity');
    }
    summaryExtra = `竞对 ${compareSignals.opportunityCount} 家高售罄且你价更低，存在提价机会窗口；`;
  } else if (Number(compareSignals.collectiveDropCount) >= collectiveDropMinCount && collectiveDropMinCount > 0) {
    if (!primaryHit) {
      actionData.direction = 'down';
      actionData.level = actionData.level === 'high' ? 'high' : 'medium';
      actionData.adjustPercent = -3;
      actionData.inventoryAction = '清库存';
      if (!actionData.reasonSignals.includes('compareCollectiveDrop')) actionData.reasonSignals.push('compareCollectiveDrop');
    }
    summaryExtra = `竞对 ${compareSignals.collectiveDropCount} 家集体降价（均降约 ${Math.abs(Number(compareSignals.collectiveDropPct) || 0)}%），需防被压价；`;
  } else if (undercutHoldEnabled && Number(compareSignals.undercutCount) > 0 && !primaryHit) {
    // 中性场景被超车：保持 hold 但文案谨慎化
    if (!actionData.reasonSignals.includes('compareUndercut')) actionData.reasonSignals.push('compareUndercut');
    summaryExtra = `竞对 ${compareSignals.undercutCount} 家价格低于你，暂观望勿盲动；`;
  }

  return { actionData, summaryExtra };
}

function applyCompareToAdviceText(advice, summaryExtra) {
  if (!summaryExtra) return advice;
  return {
    ...advice,
    summary: `${advice.summary}${summaryExtra}`,
  };
}

// ========== Range Advice 构建器 ==========

/**
 * 构建统一的 range advice（时间范围建议）
 * @param {string} scope - 范围：'future7d' | 'today' | 'yesterday' | '7d'
 * @param {Array} records - 时间序列记录
 * @param {Array} futurePrices - 远期价格（仅 future7d 需要）
 * @param {Object} dynamicThresholds - 动态阈值（可选）
 * @param {Object} options - 其他选项
 * @returns {Object} range advice 对象
 */
export function buildRangeAdviceCore(scope, records, futurePrices = [], dynamicThresholds = null, options = {}) {
  const { getDynamicThresholds } = options;

  if (scope === 'future7d') {
    return buildFuture7dAdvice(records, futurePrices, dynamicThresholds, getDynamicThresholds, options);
  }

  return buildPastRangeAdvice(scope, records, dynamicThresholds, getDynamicThresholds, options);
}

function buildFuture7dAdvice(records, futurePrices, dynamicThresholds, getDynamicThresholds, options = {}) {
  const signals = extractSignalsFromFuturePrices(futurePrices, records);

  if (!signals.sampleCount) {
    return {
      summary: '未来7天暂无可用远期价格样本。',
      trend: '建议先触发一次立即采集以生成远期价格。',
      inventory: '未来库存趋势暂无样本。',
      action: '先补齐未来7天样本，再评估价格策略。',
      generatedAt: new Date(),
      scope: 'future7d',
      sampleCount: 0,
      signals,
    };
  }

  const trendText = signals.delta >= 5
    ? `远期价格偏上行（约 +${signals.delta.toFixed(1)}%）`
    : signals.delta <= -5
      ? `远期价格偏下行（约 ${signals.delta.toFixed(1)}%）`
      : '远期价格整体平稳';

  const thresholds = dynamicThresholds || (getDynamicThresholds ? getDynamicThresholds('future7d', null) : null);

  // 使用默认阈值
  const holdOrUpSoldOutAvg = thresholds?.holdOrUpSoldOutAvg ?? 50;
  const holdOrUpTightRate = thresholds?.holdOrUpTightRate ?? 50;
  const weekendPremiumUp = thresholds?.weekendPremiumUp ?? 5;
  const gapVsNearbyUp = thresholds?.gapVsNearbyUp ?? -8;

  let actionData = {
    level: 'normal',
    direction: 'hold',
    adjustPercent: 0,
    inventoryAction: '观察',
    reasonSignals: ['volatility', 'stockDropRate'],
  };

  if (signals.futureSoldOutAvg != null && signals.futureSoldOutAvg >= holdOrUpSoldOutAvg) {
    actionData = {
      level: 'high',
      direction: 'hold_or_up',
      adjustPercent: 0,
      inventoryAction: '控库存',
      reasonSignals: ['futureSoldOutAvg'],
    };
  } else if (signals.tightRate >= holdOrUpTightRate) {
    actionData = {
      level: 'high',
      direction: 'hold_or_up',
      adjustPercent: 0,
      inventoryAction: '控库存',
      reasonSignals: ['tightRate'],
    };
  } else if (signals.weekendPremium > weekendPremiumUp) {
    actionData = {
      level: 'medium',
      direction: 'up',
      adjustPercent: 3,
      inventoryAction: '周末控房',
      reasonSignals: ['weekendPremium'],
    };
  } else if (signals.gapVsNearby <= gapVsNearbyUp) {
    actionData = {
      level: 'medium',
      direction: 'up',
      adjustPercent: 3,
      inventoryAction: '稳库存',
      reasonSignals: ['gapVsNearby'],
    };
  }

  // v2 M4：消费 compareSignals（主店信号优先，见 applyCompareSignalsToAction）
  const { actionData: actionWithCompare, summaryExtra: compareSummaryExtra } = applyCompareSignalsToAction(
    actionData,
    options.compareSignals,
    options.competitionConfig
  );

  return applyCompareToAdviceText({
    summary: `未来7天均价约 ¥${signals.avgPrice}，${trendText}。`,
    trend: `房型价差约 ${signals.roomSpread}%，波动率 ${round(signals.volatility)}%。`,
    inventory: signals.futureStockAvg != null
      ? `平均可售房间数约 ${signals.futureStockAvg}，紧张度 ${signals.tightRate}%。`
      : '未来库存趋势暂无数据。',
    action: actionWithCompare.direction === 'hold_or_up'
      ? '建议稳价或小幅提价，同步控制库存释放节奏。'
      : actionWithCompare.direction === 'up'
        ? '建议适度提价，关注周末溢价空间。'
        : actionWithCompare.direction === 'down'
          ? '竞对集体降价，建议谨慎应对，必要时小幅回调。'
          : '建议保持观察，暂无需大幅调整。',
    generatedAt: new Date(),
    scope: 'future7d',
    sampleCount: signals.sampleCount,
    signals,
    actionData: actionWithCompare,
    thresholds: thresholds || undefined,
  }, compareSummaryExtra);
}

function buildPastRangeAdvice(scope, records, dynamicThresholds, getDynamicThresholds, options = {}) {
  const signals = extractSignalsFromRecords(records);

  if (!signals.sampleCount) {
    return {
      summary: '暂无可用价格样本。',
      trend: '建议补齐采集样本。',
      inventory: '库存趋势样本不足。',
      action: '保持采集稳定后再执行策略调整。',
      generatedAt: new Date(),
      scope,
      sampleCount: 0,
      signals,
    };
  }

  const trendText = signals.delta >= 5
    ? `价格偏上行（约 +${signals.delta.toFixed(1)}%）`
    : signals.delta <= -5
      ? `价格偏下行（约 ${signals.delta.toFixed(1)}%）`
      : '价格整体平稳';

  const thresholds = dynamicThresholds || (getDynamicThresholds ? getDynamicThresholds(scope, null) : null);
  const soldOutHold = thresholds?.soldOutHold ?? 50;
  const gapVsNearbyUp = thresholds?.gapVsNearbyUp ?? -8;
  const gapVsNearbyDown = thresholds?.gapVsNearbyDown ?? 10;

  let actionData = {
    level: 'normal',
    direction: 'hold',
    adjustPercent: 0,
    inventoryAction: '观察',
    reasonSignals: ['volatility'],
  };

  if (signals.soldOutAvg >= soldOutHold) {
    actionData = {
      level: 'high',
      direction: 'hold_or_up',
      adjustPercent: 0,
      inventoryAction: '控库存',
      reasonSignals: ['soldOutAvg'],
    };
  } else if (signals.gapVsNearby <= gapVsNearbyUp) {
    actionData = {
      level: 'medium',
      direction: 'up',
      adjustPercent: 3,
      inventoryAction: '稳库存',
      reasonSignals: ['gapVsNearby'],
    };
  } else if (signals.gapVsNearby >= gapVsNearbyDown) {
    actionData = {
      level: 'medium',
      direction: 'down',
      adjustPercent: -3,
      inventoryAction: '清库存',
      reasonSignals: ['gapVsNearby', 'volatility'],
    };
  }

  // v2 M4：消费 compareSignals（主店信号优先）
  const { actionData: actionWithCompare, summaryExtra: compareSummaryExtra } = applyCompareSignalsToAction(
    actionData,
    options.compareSignals,
    options.competitionConfig
  );

  return applyCompareToAdviceText({
    summary: `近${scope === '7d' ? '7天' : scope === 'today' ? '今天' : '昨天'}均价约 ¥${signals.avgPrice}，${trendText}。`,
    trend: `波动率 ${round(signals.volatility)}%，房型价差 ${signals.roomSpread}%。`,
    inventory: `售罄率约 ${signals.soldOutAvg}%。`,
    action: actionWithCompare.direction === 'hold_or_up'
      ? '建议稳价或小幅提价，控制库存释放。'
      : actionWithCompare.direction === 'up'
        ? '建议适度提价。'
        : actionWithCompare.direction === 'down'
          ? '建议适度降价或清库存。'
          : '建议保持观察，暂无需大幅调整。',
    generatedAt: new Date(),
    scope,
    sampleCount: signals.sampleCount,
    signals,
    actionData: actionWithCompare,
    thresholds: thresholds || undefined,
  }, compareSummaryExtra);
}

// ========== Point Advice 构建器 ==========

/**
 * 构建统一的 point advice（时间点建议）
 * @param {Object} record - 单次采集记录
 * @param {Object} dynamicThresholds - 动态阈值（可选）
 * @param {Object} options - 其他选项
 * @returns {Object} point advice 对象
 */
export function buildPointAdviceCore(record, dynamicThresholds = null, options = {}) {
  const { getDynamicThresholds } = options;

  if (!record || typeof record !== 'object') {
    return {
      summary: '暂无有效采集数据。',
      action: '请先触发一次采集。',
      generatedAt: new Date(),
      sampleCount: 0,
    };
  }

  const prices = (record.rooms || []).map(r => Number(r.minPrice || 0)).filter(v => v > 0);
  const nearbyPrices = (record.nearby || []).map(n => Number(n.minPrice || 0)).filter(v => v > 0);
  const stockRows = (record.rooms || []).filter(r => Number.isFinite(Number(r.stock)));
  const soldOutRate = Number(record.soldOutRate || 0);

  if (!prices.length) {
    return {
      summary: '暂无有效房型价格数据。',
      action: '请检查房型配置或重试采集。',
      generatedAt: new Date(),
      sampleCount: 0,
    };
  }

  const avgPrice = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
  const nearbyAvg = nearbyPrices.length
    ? Math.round(nearbyPrices.reduce((a, b) => a + b, 0) / nearbyPrices.length)
    : 0;
  const gapVsNearby = nearbyAvg > 0 ? Math.round(((avgPrice - nearbyAvg) / nearbyAvg) * 100) : 0;
  const tightRate = stockRows.length
    ? Math.round((stockRows.filter(r => Number(r.stock) <= 2).length / stockRows.length) * 100)
    : 0;

  const thresholds = dynamicThresholds || (getDynamicThresholds ? getDynamicThresholds('today', null) : null);
  const soldOutHold = thresholds?.soldOutHold ?? 50;
  const gapVsNearbyUp = thresholds?.gapVsNearbyUp ?? -8;
  const gapVsNearbyDown = thresholds?.gapVsNearbyDown ?? 10;

  let actionData = {
    level: 'normal',
    direction: 'hold',
    adjustPercent: 0,
    inventoryAction: '观察',
    reasonSignals: ['volatility'],
  };

  if (soldOutRate >= soldOutHold) {
    actionData = {
      level: 'high',
      direction: 'hold_or_up',
      adjustPercent: 0,
      inventoryAction: '控库存',
      reasonSignals: ['soldOutRate'],
    };
  } else if (gapVsNearby <= gapVsNearbyUp) {
    actionData = {
      level: 'medium',
      direction: 'up',
      adjustPercent: 3,
      inventoryAction: '稳库存',
      reasonSignals: ['gapVsNearby'],
    };
  } else if (gapVsNearby >= gapVsNearbyDown) {
    actionData = {
      level: 'medium',
      direction: 'down',
      adjustPercent: -3,
      inventoryAction: '清库存',
      reasonSignals: ['gapVsNearby'],
    };
  }

  return {
    summary: `当前均价约 ¥${avgPrice}，周边均价 ¥${nearbyAvg || '--'}。`,
    trend: `与周边价差 ${gapVsNearby > 0 ? '+' : ''}${gapVsNearby}%，紧张度 ${tightRate}%。`,
    inventory: `售罄率约 ${soldOutRate}%。`,
    action: actionData.direction === 'hold_or_up'
      ? '建议稳价或小幅提价，控制库存释放。'
      : actionData.direction === 'up'
        ? '建议适度提价。'
        : actionData.direction === 'down'
          ? '建议适度降价或清库存。'
          : '建议保持观察。',
    generatedAt: new Date(),
    sampleCount: prices.length,
    signals: {
      avgPrice,
      nearbyAvg,
      gapVsNearby,
      tightRate,
      soldOutRate,
    },
    actionData,
    thresholds: thresholds || undefined,
  };
}
// 竞争圈对比信号：从 compare 聚合数据提炼决策信号（无 IO，供单测）
// compareData 由 compareService 的矩阵/序列/房型数据组装
export function extractSignalsFromCompare(compareData = {}) {
  const matrix = Array.isArray(compareData.matrix) ? compareData.matrix : []
  const series = compareData.competitorSeries || {}
  const noise = 2 // 降价噪声阈值（元），低于此不视为调价

  const competitors = matrix.filter(r => !r.isMine && Number(r.minPrice) > 0)
  const myRow = matrix.find(r => r.isMine)
  const myPrice = Number(myRow?.minPrice) > 0 ? Number(myRow.minPrice) : null

  // 我被超车：竞对最低价低于我的家数
  const undercutCount = myPrice
    ? competitors.filter(c => Number(c.minPrice) < myPrice).length
    : 0

  // 集体降价：相邻两次序列价格下调超过噪声的家数与平均降幅
  let collectiveDropCount = 0
  const drops = []
  for (const [_hid, pts] of Object.entries(series)) {
    const list = Array.isArray(pts) ? pts.filter(p => Number(p.price) > 0) : []
    if (list.length < 2) continue
    const last = list[list.length - 1]
    const prev = list[list.length - 2]
    const diff = Number(last.price) - Number(prev.price)
    if (diff <= -noise) {
      collectiveDropCount += 1
      drops.push((Number(last.price) - Number(prev.price)) / Number(prev.price) * 100)
    }
  }
  // 降幅为负，不能用 avg()（它过滤非正数）；手写均值并截断到 [-99, 0]
  const collectiveDropPct = drops.length
    ? Math.max(-99, Math.min(0, Math.round(drops.reduce((a, b) => a + b, 0) / drops.length * 10) / 10))
    : 0

  // 竞对售罄机会窗口：售罄率高且我价更低的竞对数（房型级数据可用时）
  const compRooms = compareData.competitorRooms || {}
  let opportunityCount = 0
  for (const c of competitors) {
    const rooms = Array.isArray(compRooms[c.hotelId]) ? compRooms[c.hotelId] : []
    const soldOut = rooms.length
      ? rooms.reduce((a, r) => a + (Number(r.soldOutRate) || 0), 0) / rooms.length
      : Number(c.soldOutRate) || 0
    if (soldOut >= 80 && myPrice && Number(c.minPrice) > myPrice) opportunityCount += 1
  }

  return {
    collectiveDropCount,
    collectiveDropPct, // 负数 = 集体降价，0 = 无显著下调
    undercutCount,
    opportunityCount,
    competitorCount: competitors.length,
    myPrice,
  }
}
