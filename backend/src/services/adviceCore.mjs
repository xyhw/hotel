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

// ========== 纯价格信号体系（2026-10-18）==========
// 用户拍板：OTA 库存可能是假的（制造稀缺），价格是真实的。
// 收益分析主要依据三类真实价格数据：
//   1. 自身价格历史 → 今日价的历史分位数（高位/中位/低位）
//   2. 竞争圈价格 → 圈内排名 + 市场温度（竞对曲线涨跌）
//   3. 远期挂价曲线 → 酒店自己的需求预期（哪天挂高价=预期哪天旺）
// 库存类信号（tightRate/soldOutAvg）降级为参考。

function percentileOf(value, sortedArr) {
  if (!sortedArr.length) return null;
  let below = 0;
  for (const v of sortedArr) {
    if (v < value) below++;
    else break;
  }
  return Math.round((below / sortedArr.length) * 100);
}

export function extractPriceSignals({
  todayPrice = null,
  selfHistory = [],       // [{ date, minPrice }] 每日价格序列（取当日最后一次）
  competitors = [],       // [{ name, minPrice }] 今日竞对快照
  competitorSeries = [],  // [{ date, avgPrice }] 竞对逐日均价序列
  futurePrices = [],      // [{ date, minPrice }] 未来 7 天挂价
}) {
  const out = {
    selfPercentile: null,
    selfPricePosition: 'unknown', // high / mid / low
    competitorRank: null,          // 1 = 最贵
    competitorCount: competitors.length,
    gapVsCompetitorAvg: null,      // 金额差
    undercutCount: null,           // 比我便宜的对手数
    marketTrendPct: null,          // 竞对均价 7 天趋势 %
    marketTemp: 'unknown',         // warming / cooling / stable
    weekendPremium: null,          // 远期周末溢价 %
    peakDay: null,
    peakDayPrice: null,
    futureLevelPct: null,          // 远期曲线水位 vs 今日价 %
  };

  // 1. 自身价格历史分位（用近 30 天每日最后一次价格）
  const dayLast = new Map();
  for (const r of selfHistory) {
    const p = Number(r?.minPrice);
    if (p > 0 && r?.date) dayLast.set(r.date, p);
  }
  const histPrices = [...dayLast.values()].sort((a, b) => a - b);
  if (todayPrice > 0 && histPrices.length >= 5) {
    out.selfPercentile = percentileOf(todayPrice, histPrices);
    out.selfPricePosition = out.selfPercentile >= 70 ? 'high'
      : out.selfPercentile <= 30 ? 'low' : 'mid';
  }

  // 2. 圈内排名与价差（今日快照）
  const compPrices = competitors.map(c => Number(c?.minPrice)).filter(v => v > 0);
  if (todayPrice > 0 && compPrices.length) {
    const all = [...compPrices, todayPrice].sort((a, b) => b - a); // 降序，贵在前
    out.competitorRank = all.indexOf(todayPrice) + 1;
    const compAvg = Math.round(compPrices.reduce((a, b) => a + b, 0) / compPrices.length);
    out.gapVsCompetitorAvg = todayPrice - compAvg;
    out.undercutCount = compPrices.filter(p => p < todayPrice).length;
  }

  // 3. 市场温度：竞对逐日均价序列首尾对比（7 天）
  const seriesPts = competitorSeries
    .map(d => ({ date: d?.date, price: Number(d?.avgPrice) }))
    .filter(x => x.price > 0 && x.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (seriesPts.length >= 3) {
    const first = seriesPts[0].price;
    const last = seriesPts[seriesPts.length - 1].price;
    out.marketTrendPct = first > 0 ? Number((((last - first) / first) * 100).toFixed(1)) : null;
    if (out.marketTrendPct != null) {
      out.marketTemp = out.marketTrendPct >= 2 ? 'warming'
        : out.marketTrendPct <= -2 ? 'cooling' : 'stable';
    }
  }

  // 4. 远期挂价曲线（酒店自己的需求预期）
  const futurePts = futurePrices
    .map(d => ({ date: d?.date, price: Number(d?.minPrice) }))
    .filter(x => x.price > 0 && x.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (futurePts.length >= 2) {
    const weekday = futurePts.filter(x => ![0, 6].includes(dayjs(x.date).day()));
    const weekend = futurePts.filter(x => [0, 6].includes(dayjs(x.date).day()));
    if (weekday.length && weekend.length) {
      const wdAvg = weekday.reduce((a, b) => a + b.price, 0) / weekday.length;
      const weAvg = weekend.reduce((a, b) => a + b.price, 0) / weekend.length;
      if (wdAvg > 0) {
        out.weekendPremium = Math.round(((weAvg - wdAvg) / wdAvg) * 100);
      }
    }
    const peak = futurePts.reduce((a, b) => (b.price > a.price ? b : a));
    out.peakDay = peak.date;
    out.peakDayPrice = peak.price;
    if (todayPrice > 0) {
      const futureAvg = futurePts.reduce((a, b) => a + b.price, 0) / futurePts.length;
      out.futureLevelPct = Math.round(((futureAvg - todayPrice) / todayPrice) * 100);
    }
  }

  return out;
}

// ========== 历史规律提取（2026-10-18）==========
// 从 45 天历史数据挖本店个性化规律，让建议从「市场通用」变「这家店专属」：
//   1. dowProfile：周几规律（本店自己的需求日历，周五周六旺/周二周三淡）
//   2. forecastBias：远期挂价可信度（提前≤3天挂价 vs 实际价的系统偏差）
//   3. eveningDropRate：尾盘降价习惯（晚间降价天数占比——保价建议要提示）
//   4. marketSyncPct：市场联动度（我与竞对同日同向调价的比例——价格战高危判定）
export function extractHistoricalPatterns(records = []) {
  const out = {
    dowProfile: [],       // [{ dow, label, avgPrice, devPct, samples }]
    forecastBias: null,   // { avgBias, upRate, samples } 提前≤3天
    eveningDropRate: null,
    marketSyncPct: null,
  };
  if (!Array.isArray(records) || records.length < 10) return out;

  // —— 按日聚合：每日价（当日最后一次）与日内序列 ——
  const daySeq = new Map(); // date -> [{h, p}]
  for (const r of records) {
    const p = Number(r?.minPrice);
    if (!(p > 0) || !r?.date) continue;
    if (!daySeq.has(r.date)) daySeq.set(r.date, []);
    daySeq.get(r.date).push({ h: new Date(r.scrapedAt).getHours(), p });
  }
  const dayLast = new Map([...daySeq.entries()].map(([d, seq]) => [d, seq[seq.length - 1].p]));
  const days = [...dayLast.keys()].sort();

  // —— 1. 周几规律（每 dow 至少 3 个样本才输出）——
  const DOW_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const byDow = new Map();
  for (const d of days) {
    const dow = new Date(d + 'T12:00:00').getDay();
    if (!byDow.has(dow)) byDow.set(dow, []);
    byDow.get(dow).push(dayLast.get(d));
  }
  const allPrices = days.map(d => dayLast.get(d));
  const overallAvg = allPrices.length ? allPrices.reduce((a, b) => a + b, 0) / allPrices.length : 0;
  for (const [dow, prices] of [...byDow.entries()].sort((a, b) => a[0] - b[0])) {
    if (prices.length < 3 || overallAvg <= 0) continue;
    const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
    const devPct = Math.round(((avg - overallAvg) / overallAvg) * 100);
    if (Math.abs(devPct) < 8) continue; // ±8% 以内不算显著
    out.dowProfile.push({ dow, label: DOW_LABELS[dow], avgPrice: Math.round(avg), devPct, samples: prices.length });
  }

  // —— 2. 挂价可信度（提前 ≤3 天的挂价 vs 当日实际价）——
  const pairs = [];
  for (const r of records) {
    if (!Array.isArray(r?.futurePrices) || !r?.date) continue;
    for (const f of r.futurePrices) {
      const fp = Number(f?.minPrice);
      const actual = dayLast.get(f?.date);
      if (!(fp > 0) || !actual || !f?.date) continue;
      const ahead = Math.round((new Date(f.date) - new Date(r.date)) / 86400000);
      if (ahead >= 1 && ahead <= 3) pairs.push(actual - fp);
    }
  }
  if (pairs.length >= 20) {
    const avgBias = Math.round(pairs.reduce((a, b) => a + b, 0) / pairs.length);
    const upRate = Math.round((pairs.filter(x => x > 3).length / pairs.length) * 100);
    out.forecastBias = { avgBias, upRate, samples: pairs.length };
  }

  // —— 3. 尾盘降价习惯（有早有晚记录的天：晚间末价 < 早间末价）——
  let eveningDays = 0, eveningDrops = 0;
  for (const seq of daySeq.values()) {
    const morning = seq.filter(x => x.h < 12).at(-1);
    const evening = seq.filter(x => x.h >= 17).at(-1);
    if (!morning || !evening) continue;
    eveningDays++;
    if (evening.p < morning.p) eveningDrops++;
  }
  if (eveningDays >= 8) out.eveningDropRate = Math.round((eveningDrops / eveningDays) * 100);

  // —— 4. 市场联动度（我与竞对同日「都动」的比例；nearby 逐日均价）——
  const compByDay = new Map();
  for (const r of records) {
    if (!Array.isArray(r?.nearby) || !r?.date) continue;
    const prices = r.nearby.map(n => Number(n?.minPrice)).filter(v => v > 0);
    if (prices.length) compByDay.set(r.date, Math.round(prices.reduce((a, b) => a + b, 0) / prices.length));
  }
  let both = 0, any = 0;
  for (let i = 1; i < days.length; i++) {
    const myD = dayLast.get(days[i]) - dayLast.get(days[i - 1]);
    const prevC = compByDay.get(days[i - 1]);
    const curC = compByDay.get(days[i]);
    if (prevC == null || curC == null) continue;
    const cD = curC - prevC;
    const im = Math.abs(myD) >= 5, cm = Math.abs(cD) >= 5;
    if (im || cm) { any++; if (im && cm) both++; }
  }
  if (any >= 10) out.marketSyncPct = Math.round((both / any) * 100);

  return out;
}

// ========== 建议回看闭环（2026-10-18）==========
// 上次建议了什么 → 执行后市场怎么走 → 建议对不对。让建议有记忆、可验证。
// 语义：up 建议命中 = 之后涨；down 命中 = 之后跌；hold/hold_or_up 命中 = 之后稳住或涨
export function reviewPastAdvice(records = []) {
  const out = { samples: [], summaryText: null };
  if (!Array.isArray(records) || records.length < 4) return out;

  // 找最近一条带建议的记录（至少 2 天前，给市场反应时间）
  const sorted = [...records].sort((a, b) => new Date(a.scrapedAt || a.date) - new Date(b.scrapedAt || b.date));
  const minAge = Date.now() - 3 * 86400000;
  let advRec = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const t = new Date(sorted[i].scrapedAt || sorted[i].date).getTime();
    if (t <= minAge && sorted[i]?.pointAdvice?.actionData?.direction) { advRec = sorted[i]; break; }
  }
  if (!advRec) return out;

  const dir = advRec.pointAdvice.actionData.direction;
  const priceThen = Number(advRec.minPrice) || null;
  if (!priceThen) return out;

  // 建议日之后的价格轨迹（1-3 天窗口，取最后一天 vs 建议日）
  const advDate = advRec.date;
  const after = sorted.filter(r => r.date > advDate && Number(r.minPrice) > 0);
  if (after.length < 2) return out;
  // 按 3 天窗口截取
  const windowEnd = after.filter(r => (new Date(r.date) - new Date(advDate)) / 86400000 <= 3);
  const useAfter = windowEnd.length ? windowEnd : after;
  // 窗口末日价
  const lastDay = useAfter[useAfter.length - 1];
  const priceAfter = Number(lastDay.minPrice);
  if (!priceAfter) return out;

  const change = priceAfter - priceThen;
  const changePct = priceThen > 0 ? Math.round((change / priceThen) * 100) : 0;
  // 判定：方向一致且幅度达 ±2%（hold 类：稳住=±2% 内或涨）
  let hit;
  if (dir === 'up') hit = changePct >= 2;
  else if (dir === 'down') hit = changePct <= -2;
  else hit = changePct >= -2; // hold / hold_or_up：稳住（≥-2%）或涨

  out.samples.push({
    advDate,
    direction: dir,
    priceThen,
    priceAfter,
    changePct,
    hit,
    action: String(advRec.pointAdvice.action || '').slice(0, 60),
  });

  // 人话摘要（只回看最近一次，不过度叙事）
  const daysAgo = Math.round((Date.now() - new Date(advDate).getTime()) / 86400000);
  const moveText = changePct >= 2 ? `后来涨了约 ${changePct}%（¥${priceThen}→¥${priceAfter}）`
    : changePct <= -2 ? `后来跌了约 ${Math.abs(changePct)}%（¥${priceThen}→¥${priceAfter}）`
    : `后来价格基本没动（¥${priceThen}→¥${priceAfter}）`;
  const dirText = { up: '提价', down: '降价', hold: '稳价', hold_or_up: '顶价' }[dir] || dir;
  if (hit) {
    out.summaryText = `${daysAgo} 天前建议你${dirText}，${moveText}——方向对了。`;
  } else {
    out.summaryText = `${daysAgo} 天前建议你${dirText}，但${moveText}，这次判断保守参考。`;
  }
  return out;
}

// ========== 竞对个体画像（2026-10-18）==========
// 45 天数据验证：跟风模式清晰可辨（维也纳某竞对跟风率 88%，全季某家 92%）
// 画像：followRate（我调价后 24h 内同向跟的比例）+ priceAggressiveness（低价倾向）
export function extractCompetitorProfiles(records = [], { followThresholdPct = 70, minDays = 14 } = {}) {
  const out = { profiles: [] };
  if (!Array.isArray(records) || records.length < 10) return out;

  // 按日聚合：我的价 + 各竞对的价（当日最后一次快照）
  const myDay = new Map();
  const compDays = new Map(); // name -> Map(date -> price)
  for (const r of records) {
    if (!r?.date) continue;
    if (Number(r?.minPrice) > 0) myDay.set(r.date, Number(r.minPrice));
    for (const n of (r?.nearby || [])) {
      const p = Number(n?.minPrice);
      if (n?.name && p > 0) {
        if (!compDays.has(n.name)) compDays.set(n.name, new Map());
        compDays.get(n.name).set(r.date, p);
      }
    }
  }
  const myDates = [...myDay.keys()].sort();

  for (const [name, days] of compDays) {
    if (days.size < minDays) continue;
    // 跟风率：我每次明显调价（±5元），竞对当天或次日同向跟
    let myMoves = 0, follows = 0;
    for (let i = 1; i < myDates.length; i++) {
      const d0 = myDay.get(myDates[i - 1]), d1 = myDay.get(myDates[i]);
      if (d0 == null || d1 == null || Math.abs(d1 - d0) < 5) continue;
      myMoves++;
      const dir = d1 > d0 ? 1 : -1;
      // 当天
      const cT = days.get(myDates[i]), cY = days.get(myDates[i - 1]);
      if (cT != null && cY != null && Math.abs(cT - cY) >= 4 && (cT > cY ? 1 : -1) === dir) { follows++; continue; }
      // 次日
      const nextDate = myDates[i + 1];
      if (nextDate) {
        const cN = days.get(nextDate);
        if (cN != null && cT != null && Math.abs(cN - cT) >= 4 && (cN > cT ? 1 : -1) === dir) follows++;
      }
    }
    // 价格倾向：与我同日的价差均值（负=习惯性比我便宜）
    let gaps = 0, gapSum = 0;
    for (const d of myDates) {
      const m = myDay.get(d), c = days.get(d);
      if (m != null && c != null) { gaps++; gapSum += c - m; }
    }
    const avgGap = gaps ? Math.round(gapSum / gaps) : null;
    const avgPrice = gaps ? Math.round([...days.values()].reduce((a, b) => a + b, 0) / days.size) : null;
    if (myMoves >= 5) {
      const followRate = Math.min(100, Math.round((follows / myMoves) * 100));
      out.profiles.push({
        name,
        days: days.size,
        followRate,
        isFollower: followRate >= followThresholdPct,
        avgGap,
        avgPrice,
      });
    } else if (avgGap != null) {
      // 调价互动少也给基础画像（价格倾向）
      out.profiles.push({ name, days: days.size, followRate: null, isFollower: false, avgGap, avgPrice });
    }
  }
  // 按跟风率降序（跟风者在前，提价参考价值最大）
  out.profiles.sort((a, b) => (b.followRate ?? -1) - (a.followRate ?? -1));
  return out;
}

// ========== 房型分层信号（2026-10-18）==========
// 每个房型在自己 30 天价格分布里的位置：该降谁/该提谁就不再拍脑袋。
// 降价 → 动挂在自身高位的房型（有下调空间）；提价 → 先提还在自身低位的房型（有上升空间）。
export function extractRoomTierSignals(history = [], currentRooms = [], { minHistoryDays = 8 } = {}) {
  const out = { tiers: [] };
  if (!Array.isArray(history) || !Array.isArray(currentRooms) || !currentRooms.length) return out;

  // 按房型聚合每日价格（当日最后一次）
  const roomDay = new Map(); // name -> Map(date -> price)
  for (const r of history) {
    if (!r?.date || !Array.isArray(r?.rooms)) continue;
    for (const room of r.rooms) {
      const p = Number(room?.minPrice);
      if (room?.name && p > 0) {
        if (!roomDay.has(room.name)) roomDay.set(room.name, new Map());
        roomDay.get(room.name).set(r.date, p);
      }
    }
  }
  for (const cur of currentRooms) {
    const name = cur?.name;
    const price = Number(cur?.minPrice);
    if (!name || !(price > 0)) continue;
    const days = roomDay.get(name);
    if (!days || days.size < minHistoryDays) continue;
    const sorted = [...days.values()].sort((a, b) => a - b);
    let below = 0;
    for (const v of sorted) { if (v < price) below++; else break; }
    const percentile = Math.round((below / sorted.length) * 100);
    const position = percentile >= 70 ? 'high' : percentile <= 30 ? 'low' : 'mid';
    out.tiers.push({ name, price, percentile, position, historyDays: days.size });
  }
  // 高位在前（降价的候选），低位在后
  out.tiers.sort((a, b) => b.percentile - a.percentile);
  return out;
}

// ========== 节假日日历（2026-10-18）==========
// 本地维护的中国法定节假日表（景区店刚需：假期是最大的需求事件）。
// 以国务院当年安排为准；春节/清明/端午/中秋为农历日期，逐年更新此表即可。
const HOLIDAYS = [
  { name: '元旦', start: '2027-01-01', end: '2027-01-03' },
  { name: '春节', start: '2027-02-06', end: '2027-02-12' },
  { name: '清明节', start: '2027-04-04', end: '2027-04-06' },
  { name: '劳动节', start: '2027-05-01', end: '2027-05-05' },
  { name: '端午节', start: '2027-06-09', end: '2027-06-11' },
  { name: '中秋节', start: '2027-09-15', end: '2027-09-17' },
  { name: '国庆节', start: '2027-10-01', end: '2027-10-07' },
  { name: '元旦', start: '2028-01-01', end: '2028-01-03' },
];

// 距最近假期 ≤30 天才产出信号（更远的提醒没有行动价值）
export function extractHolidaySignal(todayStr, { lookaheadDays = 30 } = {}) {
  if (!todayStr) return null;
  const today = new Date(todayStr + 'T12:00:00');
  let best = null;
  for (const h of HOLIDAYS) {
    const start = new Date(h.start + 'T12:00:00');
    const end = new Date(h.end + 'T12:00:00');
    const daysUntil = Math.round((start - today) / 86400000);
    // 假期已结束的跳过；假期中/临近的取最近
    if (today > end) continue;
    if (daysUntil > lookaheadDays) continue;
    if (!best || daysUntil < best.daysUntil) {
      best = { name: h.name, daysUntil, start: h.start, end: h.end };
    }
  }
  return best;
}

// ========== 建议复盘聚合（2026-10-18）==========
// 单条回看（reviewPastAdvice）升级为批量统计：过去 N 天所有建议的方向命中率。
// 每天只取当日最后一条建议（防一天 20 次采集灌水）；≥3 天龄的才可回看（给市场反应时间）。
// 命中语义与 reviewPastAdvice 一致：up=涨≥2% / down=跌≤-2% / hold·hold_or_up=稳住（≥-2%）或涨。
export function buildAdviceScorecard(records = [], { windowDays = 30, minAgeDays = 3 } = {}) {
  const out = {
    windowDays,
    totalAdviceDays: 0,
    reviewableDays: 0,
    hits: 0,
    hitRate: null,
    byDirection: {
      up: { total: 0, hits: 0 },
      down: { total: 0, hits: 0 },
      hold: { total: 0, hits: 0 },
      hold_or_up: { total: 0, hits: 0 },
    },
    recentMisses: [],
  };
  if (!Array.isArray(records) || records.length < 4) return out;

  // 按日聚合：每日末价 + 当日最后一条建议
  const dayPrice = new Map();
  const dayAdvice = new Map();
  for (const r of records) {
    const p = Number(r?.minPrice);
    if (p > 0 && r?.date) dayPrice.set(r.date, p);
    const dir = r?.pointAdvice?.actionData?.direction;
    if (dir && r?.date && out.byDirection[dir]) dayAdvice.set(r.date, dir);
  }
  const days = [...dayPrice.keys()].sort();
  if (!days.length) return out;

  // 只看最近 windowDays 天
  const lastDay = days[days.length - 1];
  const windowStart = new Date(new Date(lastDay + 'T12:00:00').getTime() - (windowDays - 1) * 86400000)
    .toISOString().slice(0, 10);

  let adviceDays = 0;
  const misses = [];
  for (const d of days) {
    if (d < windowStart) continue;
    const dir = dayAdvice.get(d);
    if (!dir) continue;
    adviceDays++;
    // 天龄：距末日
    const ageDays = Math.round((new Date(lastDay + 'T12:00:00') - new Date(d + 'T12:00:00')) / 86400000);
    if (ageDays < minAgeDays) continue;
    out.reviewableDays++;
    out.byDirection[dir].total++;

    // 建议日后 1-3 天窗口
    const priceThen = dayPrice.get(d);
    let priceAfter = null;
    for (const dd of days) {
      const ahead = Math.round((new Date(dd + 'T12:00:00') - new Date(d + 'T12:00:00')) / 86400000);
      if (ahead >= 1 && ahead <= 3) priceAfter = dayPrice.get(dd);
    }
    if (!priceAfter) continue; // 窗口内无价格数据，无法判定
    const changePct = priceThen > 0 ? Math.round(((priceAfter - priceThen) / priceThen) * 100) : 0;
    let hit;
    if (dir === 'up') hit = changePct >= 2;
    else if (dir === 'down') hit = changePct <= -2;
    else hit = changePct >= -2;
    if (hit) {
      out.hits++;
      out.byDirection[dir].hits++;
    } else {
      misses.push({ date: d, direction: dir, changePct });
    }
  }
  out.totalAdviceDays = adviceDays;
  if (out.reviewableDays > 0) out.hitRate = Math.round((out.hits / out.reviewableDays) * 100);
  // 最近 3 条失误（按日期倒序）
  out.recentMisses = misses.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
  return out;
}

// ========== 统一信号打包（2026-10-31）==========
//
// 为什么需要：六步决策法要求 AI 参考 priceSignals / historicalPatterns / roomTier /
// competitorProfiles / holidaySignal，但这些信号此前只在采集路径的 buildAiAdvice 内部计算，
// 且因 schema 未声明被 Mongoose 静默剥离。结果任何「读库重算」的路径（H5 实时分析、
// live-advice）传给 LLM 的都是 null，六步决策法沦为空转、输出泛泛。
//
// 这里把信号计算收敛成一个可复用函数：采集路径与实时路径用同一口径，避免再次分叉。
// 2026-10-31 追加 L1 指标体系（竞对价格带分位数 / 竞对斜率 / 未来曲线斜率）。

/** 线性插值分位数（prices 需已升序） */
function quantileSorted(sorted, q) {
  const n = sorted.length;
  if (!n) return null;
  if (n === 1) return sorted[0];
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

/** 最小二乘斜率（按索引为 x），返回「每天变动多少」 */
function linearSlope(values) {
  const n = values.length;
  if (n < 2) return null;
  const xMean = (n - 1) / 2;
  const yMean = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xMean) * (values[i] - yMean);
    den += (i - xMean) ** 2;
  }
  if (!den) return null;
  return Math.round((num / den) * 100) / 100;
}

export function buildAdviceSignalsBundle({
  records = [],        // 时间序列采集记录（顺序不限，内部按 date 升序规整）
  rooms = [],          // 当前房型快照
  nearby = [],         // 今日竞对快照
  futurePrices = [],   // 未来 7 天挂价
  history = null,      // 45 天历史（缺省回退 records）
  todayStr = '',       // 用于节假日信号，缺省今天
  competitorSeriesDays = 7,
} = {}) {
  const list = Array.isArray(records) ? records : [];
  const hist = Array.isArray(history) && history.length ? history : list;

  // 统一按日期升序（各 extract* 内部对顺序假设不一致，先规整）
  const byDateAsc = (arr) => [...arr]
    .filter(r => r && r.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const ordered = byDateAsc(list);
  const orderedHist = byDateAsc(hist);

  // —— 自身逐日价格 & 竞对逐日均价序列（后续多处复用）——
  const dayLast = new Map();
  for (const r of orderedHist) {
    const p = Number(r?.minPrice);
    if (p > 0 && r?.date) dayLast.set(r.date, p);
  }
  const selfHistory = [...dayLast.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, minPrice]) => ({ date, minPrice }));

  const compByDay = new Map();
  for (const r of orderedHist) {
    if (!Array.isArray(r?.nearby)) continue;
    const prices = r.nearby.map(n => Number(n?.minPrice)).filter(v => v > 0);
    if (!prices.length) continue;
    compByDay.set(r.date, prices.reduce((a, b) => a + b, 0) / prices.length);
  }
  const competitorSeries = [...compByDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-Math.max(1, competitorSeriesDays))
    .map(([date, avgPrice]) => ({ date, avgPrice: Math.round(avgPrice) }));

  // —— 纯价格信号（库存可能假，价格真实）——
  let priceSignals = null;
  try {
    const latest = ordered[ordered.length - 1] || {};
    priceSignals = extractPriceSignals({
      todayPrice: Number(latest.minPrice) > 0 ? Number(latest.minPrice) : null,
      selfHistory,
      competitors: (Array.isArray(nearby) ? nearby : []).map(n => ({ name: n.name, minPrice: n.minPrice })),
      competitorSeries,
      futurePrices: (Array.isArray(futurePrices) ? futurePrices : []).map(f => ({ date: f.date, minPrice: f.minPrice })),
    });
  } catch {
    priceSignals = null;
  }

  // —— L1：竞对价格带分位数（样本 <3 家不编造，返回 null）——
  let competitorPriceBands = null;
  let myBandPosition = null;
  try {
    const prices = (Array.isArray(nearby) ? nearby : [])
      .map(n => Number(n?.minPrice))
      .filter(v => v > 0)
      .sort((a, b) => a - b);
    const myPrice = Number(ordered[ordered.length - 1]?.minPrice) || null;
    if (prices.length >= 3 && myPrice > 0) {
      const p25 = quantileSorted(prices, 0.25);
      const p50 = quantileSorted(prices, 0.5);
      const p75 = quantileSorted(prices, 0.75);
      competitorPriceBands = {
        min: Math.round(prices[0]),
        max: Math.round(prices[prices.length - 1]),
        p25: Math.round(p25),
        p50: Math.round(p50),
        p75: Math.round(p75),
        count: prices.length,
      };
      myBandPosition = myPrice > p75 ? 'above_p75'
        : myPrice > p50 ? 'p50_p75'
          : myPrice > p25 ? 'p25_p50'
            : 'below_p25';
    }
  } catch {
    competitorPriceBands = null;
    myBandPosition = null;
  }

  // —— L1：竞对价格 7 天斜率（元/天）——
  let competitorTrendSlope = null;
  let competitorTrendDirection = null;
  try {
    const slope = linearSlope(competitorSeries.map(p => Number(p.avgPrice)));
    if (slope != null) {
      competitorTrendSlope = slope;
      competitorTrendDirection = slope > 0.5 ? 'rising' : slope < -0.5 ? 'falling' : 'flat';
    }
  } catch { /* 保持 null */ }

  // —— L1：未来挂价曲线斜率（远期是上翘还是下探）——
  let futurePriceSlope = null;
  let futurePriceDirection = null;
  try {
    const vals = (Array.isArray(futurePrices) ? futurePrices : [])
      .map(f => Number(f?.minPrice))
      .filter(v => v > 0);
    const slope = linearSlope(vals);
    if (slope != null) {
      futurePriceSlope = slope;
      futurePriceDirection = slope > 0.5 ? 'upward' : slope < -0.5 ? 'downward' : 'flat';
    }
  } catch { /* 保持 null */ }

  // —— 历史规律 / 建议回看 / 竞对画像 / 房型分层 / 节假日 / 未来走势 ——
  let historicalPatterns = null;
  try { historicalPatterns = extractHistoricalPatterns(orderedHist); } catch { historicalPatterns = null; }

  let adviceReview = null;
  try { adviceReview = reviewPastAdvice(orderedHist); } catch { adviceReview = null; }

  let competitorProfiles = null;
  try { competitorProfiles = extractCompetitorProfiles(orderedHist); } catch { competitorProfiles = null; }

  let roomTier = null;
  try { roomTier = extractRoomTierSignals(orderedHist, Array.isArray(rooms) ? rooms : []); } catch { roomTier = null; }

  let holidaySignal = null;
  try {
    const today = todayStr || ordered[ordered.length - 1]?.date || new Date().toISOString().slice(0, 10);
    holidaySignal = extractHolidaySignal(today);
  } catch { holidaySignal = null; }

  let futureSignals = null;
  try { futureSignals = extractSignalsFromFuturePrices(Array.isArray(futurePrices) ? futurePrices : [], ordered); } catch { futureSignals = null; }

  return {
    priceSignals,
    competitorPriceBands,
    myBandPosition,
    competitorTrendSlope,
    competitorTrendDirection,
    futurePriceSlope,
    futurePriceDirection,
    historicalPatterns,
    adviceReview,
    competitorProfiles,
    roomTier,
    holidaySignal,
    futureSignals,
  };
}

// ========== R1 空建议读层回退（2026-11-07）==========

const EMPTY_POINT_ADVICE = { summary: '', trend: '', inventory: '', action: '', generatedAt: null };

function pointAdviceHasText(advice) {
  return !!(advice && typeof advice === 'object' && String(advice.summary || '').trim().length > 0);
}

/**
 * 从同批记录里选建议：selected 的建议为空（竞对快照落库的空壳）时，
 * 回退到最近一条有内容的建议。价格/房型等数据仍由调用方用 selected 最新值，
 * 只有建议文案回退（advice.fallbackFrom 标注回退来源，供前端提示「建议基于上一时点」）。
 * @param {Array} records 同店同日记录（任意顺序，内部按 scrapedAt 降序找最近有内容的）
 * @param {object|null} selected 当前选中的记录
 * @returns {{ advice: object, fallbackFrom: Date|null }}
 */
export function pickPointAdviceWithFallback(records, selected) {
  const selectedAdvice = selected?.pointAdvice;
  if (pointAdviceHasText(selectedAdvice)) {
    return { advice: selectedAdvice, fallbackFrom: null };
  }
  // selected 无内容 → 从 records 里找最近一条有内容的建议
  const withText = (Array.isArray(records) ? records : [])
    .filter((r) => r?.pointAdvice && pointAdviceHasText(r.pointAdvice) && r.pointAdvice !== selectedAdvice)
    .sort((a, b) => new Date(b.scrapedAt || 0) - new Date(a.scrapedAt || 0));
  if (withText.length) {
    const src = withText[0].pointAdvice;
    return {
      advice: { ...src, fallbackFrom: withText[0].scrapedAt || null },
      fallbackFrom: withText[0].scrapedAt || null,
    };
  }
  return { advice: { ...EMPTY_POINT_ADVICE }, fallbackFrom: null };
}
