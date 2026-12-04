import { Router } from 'express';
import dayjs from 'dayjs';

import MonitorList from '../../models/MonitorList.mjs';
import ScrapeRecord from '../../models/ScrapeRecord.mjs';
import RangeAdviceLog from '../../models/RangeAdviceLog.mjs';
import AiAdvicePageCache from '../../models/AiAdvicePageCache.mjs';
import AiAdviceFeedback from '../../models/AiAdviceFeedback.mjs';
import { opLog } from '../../middleware/logger.mjs';
import { validatePointAdviceParams, validateRangeAdviceParams } from '../../middleware/paramValidator.mjs';
import { getAiEngineConfig, saveAiEngineConfig, toAiEngineAdminDto } from '../../services/aiEngineConfig.mjs';
import { normalizeFallbackEngines } from '../../services/engineRouter.mjs';
import { getAiRuleConfig, saveAiRuleConfig, toAiRuleAdminDto } from '../../services/aiRuleConfig.mjs';
import { getMailConfig, saveMailConfig, toMailConfigAdminDto } from '../../services/mailConfig.mjs';
import { getCandidateSignalsForScope, getFeedbackSignalWeights, buildThresholdSnapshot } from '../../services/aiAdviceFeedback.mjs';
import { fetchAvailableModels, testAiModel } from '../../services/aiAdviceLlm.mjs';
import { sendMailTest } from '../../services/authMail.mjs';
import { buildNearbyDisplayRows } from '../../services/nearbyContext.mjs';

const RULE_META = {
  point: {
    soldOutHold: { label: '售罄率保库存阈值', effect: '售罄或库存紧张到这个水平后，建议更偏保价、控折扣。' },
    gapVsNearbyUp: { label: '低于竞圈提价阈值', effect: '比竞圈便宜较多时，建议小步提价试探。' },
    gapVsNearbyDown: { label: '高于竞圈回调阈值', effect: '比竞圈贵太多时，建议回调高价房型。' },
    observe: { label: '波动观察', effect: '没有明显阈值命中时，先观察波动和房型结构。' },
  },
  range: {
    holdOrUpSoldOutAvg: { label: '未来售罄率控库存阈值', effect: '未来7天售罄率偏高时，更偏控库存和保收益。' },
    holdOrUpTightRate: { label: '库存紧张率阈值', effect: '当前房型库存紧张时，更偏控房和保价。' },
    weekendPremiumUp: { label: '周末溢价提价阈值', effect: '周末溢价明显时，建议拆开周末与工作日策略。' },
    gapVsNearbyUp: { label: '未来低于竞圈提价阈值', effect: '未来7天均价低于竞圈较多时，建议有上探空间。' },
    observe: { label: '趋势观察', effect: '没有明显阈值命中时，按波动率和库存趋势继续观察。' },
  },
};

const SIGNAL_META = {
  tightRate: '当前库存紧张率',
  soldOutAvg: '近7天平均售罄率',
  futureSoldOutAvg: '未来7天平均售罄率',
  gapVsNearby: '相对竞圈价差',
  weekendPremium: '周末溢价',
  volatility: '价格波动率',
  roomSpread: '房型价差',
  stockDropRate: '未来库存下降幅度',
};

function formatMetricValue(key, value) {
  if (value == null || value === '') return '-';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (['tightRate', 'soldOutAvg', 'futureSoldOutAvg', 'gapVsNearby', 'weekendPremium', 'volatility', 'roomSpread', 'stockDropRate'].includes(key)) {
    return `${n}%`;
  }
  return `${n}`;
}

function explainReasonSignals(reasonSignals = [], basis = {}) {
  return [...new Set((reasonSignals || []).map((item) => String(item || '').trim()).filter(Boolean))]
    .map((signal) => `${SIGNAL_META[signal] || signal}=${formatMetricValue(signal, basis?.[signal])}`)
    .join('；');
}

function dedupeByHotel(records = [], limit = 6) {
  const seen = new Set();
  const out = [];
  for (const row of records || []) {
    const key = String(row?.hotelId || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

function buildPointRuleHitExample(record = {}) {
  const advice = record?.pointAdvice || {};
  const actionData = advice?.actionData || {};
  const reasonSignals = Array.isArray(actionData?.reasonSignals) ? actionData.reasonSignals : [];
  if (!reasonSignals.length && !actionData?.direction) return null;

  let ruleKey = 'observe';
  if (reasonSignals.includes('tightRate') || reasonSignals.includes('soldOutAvg')) ruleKey = 'soldOutHold';
  else if (reasonSignals.includes('gapVsNearby') && actionData?.direction === 'up') ruleKey = 'gapVsNearbyUp';
  else if (reasonSignals.includes('gapVsNearby') && actionData?.direction === 'down') ruleKey = 'gapVsNearbyDown';

  const meta = RULE_META.point[ruleKey] || { label: ruleKey, effect: '' };
  return {
    scope: 'point7d',
    hotelId: record.hotelId,
    hotelName: record.hotelName || '',
    sampledAt: record.scrapedAt || record.createdAt || null,
    ruleKey,
    ruleLabel: meta.label,
    ruleEffect: meta.effect,
    action: advice?.action || '',
    direction: actionData?.direction || '',
    adjustPercent: Number(actionData?.adjustPercent || 0),
    reasonsText: explainReasonSignals(reasonSignals, advice?.basis || {}),
  };
}

function classifyRuleBucket(hit = {}) {
  const direction = String(hit?.direction || '');
  if (direction === 'up') return '提价';
  if (direction === 'down') return '回调';
  if (direction === 'hold_or_up') return '控库存';
  return '观察';
}

function buildRuleHitStats(rows = []) {
  const statsMap = new Map();
  for (const row of rows || []) {
    const key = String(row?.ruleKey || 'observe');
    if (!statsMap.has(key)) {
      statsMap.set(key, {
        ruleKey: key,
        ruleLabel: row?.ruleLabel || key,
        bucket: classifyRuleBucket(row),
        count24h: 0,
        count7d: 0,
      });
    }
    const item = statsMap.get(key);
    const ts = new Date(row?.sampledAt || 0).getTime();
    if (!Number.isFinite(ts)) continue;
    const age = Date.now() - ts;
    if (age <= 24 * 3600 * 1000) item.count24h += 1;
    if (age <= 7 * 24 * 3600 * 1000) item.count7d += 1;
  }
  return Array.from(statsMap.values()).sort((a, b) => b.count24h - a.count24h || b.count7d - a.count7d || a.ruleLabel.localeCompare(b.ruleLabel));
}

function buildRangeRuleHitExample(record = {}, thresholds = {}) {
  const futurePrices = Array.isArray(record?.futurePrices) ? record.futurePrices : [];
  const arr = futurePrices.map((item) => Number(item?.avgPrice || 0)).filter((value) => value > 0);
  if (!arr.length) return null;

  const latestRooms = Array.isArray(record?.rooms) ? record.rooms : [];
  const stockRows = latestRooms.filter((item) => Number.isFinite(Number(item?.stock)));
  const tightRate = stockRows.length ? Math.round((stockRows.filter((item) => Number(item?.stock) <= 2).length / stockRows.length) * 100) : 0;
  const weekend = [];
  const weekday = [];
  const dayStocks = [];
  const daySoldOutRates = [];
  for (const item of futurePrices) {
    const price = Number(item?.avgPrice || 0);
    const dow = dayjs(item?.date).day();
    if (price > 0) {
      if (dow === 0 || dow === 6) weekend.push(price);
      else weekday.push(price);
    }
    if (Number.isFinite(Number(item?.totalAvailableRooms)) && Number(item?.totalAvailableRooms) >= 0) {
      dayStocks.push(Number(item.totalAvailableRooms));
    }
    if (Number.isFinite(Number(item?.soldOutRate)) && Number(item?.soldOutRate) >= 0) {
      daySoldOutRates.push(Number(item.soldOutRate));
    }
  }
  const weekendAvg = weekend.length ? Math.round(weekend.reduce((a, b) => a + b, 0) / weekend.length) : 0;
  const weekdayAvg = weekday.length ? Math.round(weekday.reduce((a, b) => a + b, 0) / weekday.length) : 0;
  const weekendPremium = weekdayAvg > 0 ? Math.round(((weekendAvg - weekdayAvg) / weekdayAvg) * 100) : 0;
  const nearbyPrices = (record?.nearby || []).map((item) => Number(item?.minPrice || 0)).filter((value) => value > 0);
  const nearbyAvg = nearbyPrices.length ? Math.round(nearbyPrices.reduce((a, b) => a + b, 0) / nearbyPrices.length) : 0;
  const avg = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
  const gapVsNearby = nearbyAvg > 0 ? Math.round(((avg - nearbyAvg) / nearbyAvg) * 100) : 0;
  const futureSoldOutAvg = daySoldOutRates.length ? Math.round(daySoldOutRates.reduce((a, b) => a + b, 0) / daySoldOutRates.length) : null;
  const stockDropRate = dayStocks.length >= 2 && dayStocks[0] > 0 ? Math.round(((dayStocks[0] - dayStocks[dayStocks.length - 1]) / dayStocks[0]) * 100) : null;
  const variance = arr.reduce((sum, value) => sum + Math.pow(value - avg, 2), 0) / arr.length;
  const volatility = avg > 0 ? Number((Math.sqrt(variance) / avg).toFixed(1)) : 0;

  let ruleKey = 'observe';
  let reasonSignals = ['volatility', 'stockDropRate'];
  if ((futureSoldOutAvg != null && futureSoldOutAvg >= Number(thresholds.holdOrUpSoldOutAvg || 50)) || tightRate >= Number(thresholds.holdOrUpTightRate || 50)) {
    ruleKey =
      futureSoldOutAvg != null && futureSoldOutAvg >= Number(thresholds.holdOrUpSoldOutAvg || 50)
        ? 'holdOrUpSoldOutAvg'
        : 'holdOrUpTightRate';
    reasonSignals = ['futureSoldOutAvg', 'tightRate'];
  } else if (weekendPremium > Number(thresholds.weekendPremiumUp || 5)) {
    ruleKey = 'weekendPremiumUp';
    reasonSignals = ['weekendPremium'];
  } else if (gapVsNearby <= Number(thresholds.gapVsNearbyUp || -8)) {
    ruleKey = 'gapVsNearbyUp';
    reasonSignals = ['gapVsNearby'];
  }

  const meta = RULE_META.range[ruleKey] || { label: ruleKey, effect: '' };
  const direction = ruleKey === 'gapVsNearbyUp' || ruleKey === 'weekendPremiumUp' ? 'up' : ruleKey === 'observe' ? 'hold' : 'hold_or_up';
  const action =
    ruleKey === 'gapVsNearbyUp' || ruleKey === 'weekendPremiumUp'
      ? '建议：按入住日做阶梯价，关键日期小步提价并观察转化。'
      : ruleKey === 'observe'
        ? '建议：维持当前价带，按波动率动态调价并持续跟踪库存去化。'
        : '建议：优先控库存，未来高峰日先保价再放量；低需求日再做小幅折扣。';

  return {
    scope: 'future7d',
    hotelId: record.hotelId,
    hotelName: record.hotelName || '',
    sampledAt: record.scrapedAt || record.createdAt || null,
    ruleKey,
    ruleLabel: meta.label,
    ruleEffect: meta.effect,
    action,
    direction,
    adjustPercent: ruleKey === 'gapVsNearbyUp' || ruleKey === 'weekendPremiumUp' ? 3 : 0,
    reasonsText: explainReasonSignals(reasonSignals, { futureSoldOutAvg, tightRate, weekendPremium, gapVsNearby, stockDropRate, volatility }),
  };
}

export function createAdminAiRouter() {
  const router = Router();

  router.get('/ai-advice-config', async (req, res, next) => {
    try {
      const config = await getAiEngineConfig();
      res.json({ config: toAiEngineAdminDto(config) });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ai-advice-config',
    opLog('settings.ai_advice.save', () => ({ target: 'aiAdvice.config' })),
    async (req, res, next) => {
      try {
        const body = req.body || {};
        const existingFallbacks = (await getAiEngineConfig())?.fallbacks || [];
        // 2026-10-31：兜底引擎可配置（含各自 timeoutMs/maxTokens）。
        // 主模型若为「慢但强」的重推理模型，兜底引擎需要更快失败切换，
        // 因此必须允许每个兜底项携带自己的超时。结构经 normalizeFallbackEngines 归一化，
        // 非法项（缺 baseUrl/apiKey/model）直接剔除，不写库。
        // 未提交 fallbacks 时保持原值不动（避免误清空运营已有配置）。
        const fallbacksInput = Array.isArray(body.fallbacks)
          ? normalizeFallbackEngines(
              body.fallbacks.map((f) => ({
                ...f,
                // apiKey 传空串表示「保持原值」：按序号回填现有 key，避免前端不回显明文导致丢 key
                apiKey: (typeof f?.apiKey === 'string' && f.apiKey !== '')
                  ? f.apiKey
                  : (existingFallbacks[Number(f?.index)]?.apiKey || ''),
              }))
            )
          : undefined;

        const saved = await saveAiEngineConfig(
          {
            enabled: body.enabled,
            provider: body.provider,
            model: body.model,
            baseUrl: body.baseUrl,
            apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
            temperature: body.temperature,
            maxTokens: body.maxTokens,
            timeoutMs: body.timeoutMs,
            fallbackToRules: body.fallbackToRules,
            outputMode: body.outputMode,
            pointAdvice: body.pointAdvice || {},
            rangeAdvice: body.rangeAdvice || {},
            ...(fallbacksInput ? { fallbacks: fallbacksInput } : {}),
          },
          {
            preserveApiKey: typeof body.apiKey !== 'string' || body.apiKey === '',
          }
        );

        res.json({ ok: true, config: toAiEngineAdminDto(saved) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/ai-rule-config', async (req, res, next) => {
    try {
      const config = await getAiRuleConfig();
      res.json({ config: toAiRuleAdminDto(config) });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ai-rule-config',
    opLog('settings.ai_rule.save', () => ({ target: 'aiAdvice.ruleConfig' })),
    validatePointAdviceParams,
    validateRangeAdviceParams,
    async (req, res, next) => {
      try {
        const saved = await saveAiRuleConfig(req.body || {});
        res.json({ ok: true, config: toAiRuleAdminDto(saved) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post('/ai-advice-models', async (req, res, next) => {
    try {
      const existing = await getAiEngineConfig();
      const body = req.body || {};
      const config = {
        ...existing,
        provider: body.provider ?? existing.provider,
        baseUrl: body.baseUrl ?? existing.baseUrl,
        apiKey: typeof body.apiKey === 'string' && body.apiKey !== '' ? body.apiKey : existing.apiKey,
        timeoutMs: body.timeoutMs ?? existing.timeoutMs,
      };
      const models = await fetchAvailableModels(config);
      res.json({ ok: true, models });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai-advice-test', async (req, res, next) => {
    try {
      const existing = await getAiEngineConfig();
      const body = req.body || {};
      const config = {
        ...existing,
        provider: body.provider ?? existing.provider,
        baseUrl: body.baseUrl ?? existing.baseUrl,
        apiKey: typeof body.apiKey === 'string' && body.apiKey !== '' ? body.apiKey : existing.apiKey,
        model: body.model ?? existing.model,
        temperature: body.temperature ?? existing.temperature,
        maxTokens: body.maxTokens ?? existing.maxTokens,
        timeoutMs: body.timeoutMs ?? existing.timeoutMs,
      };
      const result = await testAiModel(config);
      res.json({ ok: true, result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai-rule-observability', async (req, res, next) => {
    try {
      const ruleConfig = await getAiRuleConfig();
      const future7dSignalWeights = await getFeedbackSignalWeights({
        scope: 'future7d',
        reasonSignals: getCandidateSignalsForScope('future7d'),
        maxDays: 7,
      });
      const point7dSignalWeights = await getFeedbackSignalWeights({
        scope: '7d',
        reasonSignals: getCandidateSignalsForScope('7d'),
        maxDays: 7,
      });

      const future7dDynamic = buildThresholdSnapshot('future7d', future7dSignalWeights);
      const pointDynamic = buildThresholdSnapshot('7d', point7dSignalWeights);

      const future7dRows = future7dDynamic.map((row) => {
        const configured = ruleConfig?.range?.[row.key] ?? row.current;
        const meta = RULE_META.range[row.key] || { label: row.key, effect: '' };
        return {
          ...row,
          label: meta.label,
          effect: meta.effect,
          configured,
          final: configured,
          source: ruleConfig?.range?.[row.key] !== undefined ? 'admin' : 'feedback',
        };
      });
      const point7dRows = pointDynamic.map((row) => {
        const configured = ruleConfig?.point?.[row.key] ?? row.current;
        const meta = RULE_META.point[row.key] || { label: row.key, effect: '' };
        return {
          ...row,
          label: meta.label,
          effect: meta.effect,
          configured,
          final: configured,
          source: ruleConfig?.point?.[row.key] !== undefined ? 'admin' : 'feedback',
        };
      });

      const [recentPointRaw, recentRangeRaw] = await Promise.all([
        ScrapeRecord.find({ 'pointAdvice.actionData': { $exists: true }, 'pointAdvice.generatedAt': { $ne: null } })
          .sort({ scrapedAt: -1 })
          .limit(30)
          .select({ hotelId: 1, hotelName: 1, scrapedAt: 1, pointAdvice: 1 })
          .lean(),
        ScrapeRecord.find({ futurePrices: { $exists: true, $ne: [] } })
          .sort({ scrapedAt: -1 })
          .limit(30)
          .select({ hotelId: 1, hotelName: 1, scrapedAt: 1, futurePrices: 1, rooms: 1, nearby: 1 })
          .lean(),
      ]);

      const recentRangeHotelIds = dedupeByHotel(recentRangeRaw).map((row) => String(row.hotelId || '')).filter(Boolean);
      const monitorRows = recentRangeHotelIds.length
        ? await MonitorList.find(
            { hotelId: { $in: recentRangeHotelIds } },
            { hotelId: 1, competitorHotels: 1, nearbyCandidates: 1 }
          ).lean()
        : [];
      const monitorMap = new Map(monitorRows.map((row) => [String(row.hotelId || ''), row]));
      const hydratedRangeRaw = dedupeByHotel(recentRangeRaw).map((row) => ({
        ...row,
        nearby: buildNearbyDisplayRows(row, monitorMap.get(String(row.hotelId || '')) || null, row.hotelId, row.scrapedAt || null, 3),
      }));

      const finalRangeThresholds = Object.fromEntries(future7dRows.map((row) => [row.key, row.final]));
      const recentRuleHits = {
        point7d: dedupeByHotel(recentPointRaw).map(buildPointRuleHitExample).filter(Boolean),
        future7d: hydratedRangeRaw.map((row) => buildRangeRuleHitExample(row, finalRangeThresholds)).filter(Boolean),
      };
      const ruleHitStats = {
        point7d: buildRuleHitStats(recentRuleHits.point7d),
        future7d: buildRuleHitStats(recentRuleHits.future7d),
      };

      const merged = {
        future7d: future7dRows,
        point7d: point7dRows,
        signalWeights: {
          future7d: (future7dSignalWeights.signals || []).map((item) => ({ ...item, label: SIGNAL_META[item.signal] || item.signal })),
          point7d: (point7dSignalWeights.signals || []).map((item) => ({ ...item, label: SIGNAL_META[item.signal] || item.signal })),
        },
        recentRuleHits,
        ruleHitStats,
        rules: toAiRuleAdminDto(ruleConfig),
      };

      res.json({ ok: true, observability: merged });
    } catch (err) {
      next(err);
    }
  });

  router.get('/mail-config', async (req, res, next) => {
    try {
      const config = await getMailConfig();
      res.json({ config: toMailConfigAdminDto(config) });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/mail-config',
    opLog('settings.mail.save', () => ({ target: 'mail.config' })),
    async (req, res, next) => {
      try {
        const body = req.body || {};
        const saved = await saveMailConfig(
          {
            enabled: body.enabled,
            provider: body.provider,
            baseUrl: body.baseUrl,
            apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
            fromAddress: body.fromAddress,
            fromName: body.fromName,
            frontendBaseUrl: body.frontendBaseUrl,
            passwordReset: body.passwordReset || {},
            emailVerify: body.emailVerify || {},
          },
          {
            preserveApiKey: typeof body.apiKey !== 'string' || body.apiKey === '',
          }
        );

        res.json({ ok: true, config: toMailConfigAdminDto(saved) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/mail-config/test',
    opLog('settings.mail.test', () => ({ target: 'mail.config' })),
    async (req, res, next) => {
      try {
        const body = req.body || {};
        const testEmail = String(body.email || '').trim();
        if (!testEmail) return res.status(400).json({ error: '测试邮箱不能为空' });

        const existing = await getMailConfig();
        const previewConfig = {
          ...existing,
          enabled: body.enabled === undefined ? existing.enabled : body.enabled,
          provider: body.provider ?? existing.provider,
          baseUrl: body.baseUrl ?? existing.baseUrl,
          apiKey: typeof body.apiKey === 'string' && body.apiKey !== '' ? body.apiKey : existing.apiKey,
          fromAddress: body.fromAddress ?? existing.fromAddress,
          fromName: body.fromName ?? existing.fromName,
          frontendBaseUrl: body.frontendBaseUrl ?? existing.frontendBaseUrl,
          passwordReset: { ...existing.passwordReset, ...(body.passwordReset || {}) },
          emailVerify: { ...existing.emailVerify, ...(body.emailVerify || {}) },
        };

        const result = await sendMailTest({
          email: testEmail,
          nickname: body.nickname || '测试用户',
          kind: body.kind === 'emailVerify' ? 'emailVerify' : 'passwordReset',
          config: previewConfig,
        });

        res.json({ ok: true, result });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/ai-advice-overview', async (req, res, next) => {
    try {
      const since24h = dayjs().subtract(24, 'hour').toDate();
      const [rangeAdviceStats, aiPageCacheStats, recentLogs] = await Promise.all([
        RangeAdviceLog.aggregate([
          { $match: { createdAt: { $gte: since24h } } },
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
              avgDurationMs: { $avg: '$durationMs' },
              cacheHits: { $sum: { $cond: [{ $eq: ['$cacheHit', true] }, 1, 0] } },
              llmUsed: { $sum: { $cond: [{ $eq: ['$usedLlm', true] }, 1, 0] } },
            },
          },
        ]),
        AiAdvicePageCache.aggregate([
          { $match: { updatedAt: { $gte: since24h } } },
          { $group: { _id: '$scope', count: { $sum: 1 } } },
        ]),
        RangeAdviceLog.find({ createdAt: { $gte: since24h } }).sort({ createdAt: -1 }).limit(10).lean(),
      ]);

      const statusMap = Object.fromEntries(rangeAdviceStats.map((item) => [String(item._id), item]));
      const cacheMap = Object.fromEntries(aiPageCacheStats.map((item) => [String(item._id), Number(item.count || 0)]));
      const total = ['success', 'fallback', 'error', 'cache_hit'].reduce((sum, key) => sum + Number(statusMap[key]?.count || 0), 0);
      const cacheHits = ['success', 'fallback', 'error', 'cache_hit'].reduce((sum, key) => sum + Number(statusMap[key]?.cacheHits || 0), 0);
      const llmUsed = ['success', 'fallback', 'error', 'cache_hit'].reduce((sum, key) => sum + Number(statusMap[key]?.llmUsed || 0), 0);
      const durationPool = rangeAdviceStats.map((item) => ({ count: Number(item.count || 0), avg: Number(item.avgDurationMs || 0) })).filter((item) => item.count > 0);
      const avgDurationMs = durationPool.length
        ? Math.round(durationPool.reduce((sum, item) => sum + item.count * item.avg, 0) / durationPool.reduce((sum, item) => sum + item.count, 0))
        : 0;

      res.json({
        summary: {
          last24hTotal: total,
          success: Number(statusMap.success?.count || 0),
          fallback: Number(statusMap.fallback?.count || 0),
          error: Number(statusMap.error?.count || 0),
          cacheHitStatusCount: Number(statusMap.cache_hit?.count || 0),
          cacheHits,
          llmUsed,
          avgDurationMs,
          overviewCacheEntries: Number(cacheMap.overview || 0),
          detailCacheEntries: Number(cacheMap.detail || 0),
        },
        recentLogs: recentLogs.map((item) => ({
          id: item._id,
          hotelId: item.hotelId,
          hotelName: item.hotelName,
          scope: item.scope,
          status: item.status,
          cacheHit: item.cacheHit,
          usedLlm: item.usedLlm,
          durationMs: item.durationMs,
          reason: item.reason || '',
          model: item.model || '',
          createdAt: item.createdAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai-advice-feedbacks', async (req, res, next) => {
    try {
      const { hotelId, feedback, q, limit = 20, offset = 0 } = req.query;
      const query = {};
      if (hotelId) query.hotelId = hotelId;
      if (feedback) query.feedback = feedback;
      if (q) {
        query.$or = [
          { hotelName: { $regex: q, $options: 'i' } },
          { headline: { $regex: q, $options: 'i' } },
          { note: { $regex: q, $options: 'i' } },
          { model: { $regex: q, $options: 'i' } },
        ];
      }

      const [logs, total, summary, signalAgg, scopeAgg, sourceAgg, patternAgg] = await Promise.all([
        AiAdviceFeedback.find(query).sort({ updatedAt: -1 }).skip(Number(offset) || 0).limit(Math.min(100, Number(limit) || 20)).lean(),
        AiAdviceFeedback.countDocuments(query),
        AiAdviceFeedback.aggregate([{ $match: query }, { $group: { _id: '$feedback', count: { $sum: 1 } } }]),
        AiAdviceFeedback.aggregate([
          { $match: { ...query, reasonSignals: { $exists: true, $ne: [] } } },
          { $unwind: '$reasonSignals' },
          { $group: { _id: { signal: '$reasonSignals', feedback: '$feedback' }, count: { $sum: 1 } } },
        ]),
        AiAdviceFeedback.aggregate([{ $match: query }, { $group: { _id: { scope: '$scope', feedback: '$feedback' }, count: { $sum: 1 } } }]),
        AiAdviceFeedback.aggregate([{ $match: query }, { $group: { _id: { source: '$source', feedback: '$feedback' }, count: { $sum: 1 } } }]),
        AiAdviceFeedback.aggregate([
          { $match: { ...query, patternKeys: { $exists: true, $ne: [] } } },
          { $unwind: '$patternKeys' },
          { $group: { _id: { pattern: '$patternKeys', feedback: '$feedback' }, count: { $sum: 1 } } },
        ]),
      ]);

      const summaryMap = Object.fromEntries(summary.map((item) => [String(item._id), Number(item.count || 0)]));

      const toAttributionRows = (rows, field) => {
        const grouped = new Map();
        for (const row of rows || []) {
          const name = String(row?._id?.[field] || '').trim() || 'unknown';
          if (!grouped.has(name)) grouped.set(name, { name, like: 0, dislike: 0, total: 0, approvalRate: 0 });
          const item = grouped.get(name);
          const fb = String(row?._id?.feedback || '');
          const count = Number(row?.count || 0);
          if (fb === 'like') item.like += count;
          if (fb === 'dislike') item.dislike += count;
          item.total += count;
        }
        return Array.from(grouped.values()).map((item) => ({
          ...item,
          approvalRate: item.total > 0 ? Math.round((item.like / item.total) * 100) : 0,
        }));
      };

      res.json({
        logs,
        total,
        summary: {
          like: Number(summaryMap.like || 0),
          dislike: Number(summaryMap.dislike || 0),
          total: Number(summaryMap.like || 0) + Number(summaryMap.dislike || 0),
        },
        attribution: {
          signals: toAttributionRows(signalAgg, 'signal').sort((a, b) => b.total - a.total || a.approvalRate - b.approvalRate),
          scopes: toAttributionRows(scopeAgg, 'scope').sort((a, b) => b.total - a.total),
          sources: toAttributionRows(sourceAgg, 'source').sort((a, b) => b.total - a.total),
          patterns: toAttributionRows(patternAgg, 'pattern').sort((a, b) => b.total - a.total || a.approvalRate - b.approvalRate),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/range-advice-logs', async (req, res, next) => {
    try {
      const { hotelId, scope, status, q, limit = 50, offset = 0 } = req.query;
      const query = {};
      if (hotelId) query.hotelId = hotelId;
      if (scope) query.scope = scope;
      if (status) query.status = status;
      if (q) {
        query.$or = [
          { hotelName: { $regex: q, $options: 'i' } },
          { reason: { $regex: q, $options: 'i' } },
          { model: { $regex: q, $options: 'i' } },
        ];
      }
      const [total, logs] = await Promise.all([
        RangeAdviceLog.countDocuments(query),
        RangeAdviceLog.find(query)
          .sort({ createdAt: -1 })
          .skip(Number(offset))
          .limit(Math.min(Number(limit), 200))
          .lean(),
      ]);
      res.json({ total, logs });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
