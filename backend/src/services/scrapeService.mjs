// src/services/scrapeService.mjs - 采集引擎封装（独立运行，不依赖 jjhotel skill）
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import ScrapeJob from '../models/ScrapeJob.mjs';
import MonitorList from '../models/MonitorList.mjs';
import { checkScrapeWindowAsync } from '../utils/scheduleHelper.mjs';
import { checkAlerts, checkCompareAlerts } from './alertService.mjs';
import { cacheDel } from '../config/redis.mjs';
import { searchNearbyCrossBrand } from './geoHotelSearch.mjs';
import { normalizeProviderContext } from './providerCatalog.mjs';
import { normalizeProviderDistanceMeters } from './providerDistance.mjs';
import dayjs from 'dayjs';
import { buildHotelDetailUrl } from '../utils/hotel-url.mjs';
import { getUserEntitlements } from './entitlements.mjs';

const SCRAPE_TASK_TIMEOUT_MS = Math.max(10_000, Number(process.env.SCRAPE_TASK_TIMEOUT_MS || 90_000));
const SCHEDULER_RETRY_MAX = Math.max(0, Number(process.env.SCHEDULER_RETRY_MAX || 0));
const SCRAPE_QUEUE_DISABLED = process.env.SCRAPE_QUEUE_DISABLED === 'true';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, timeoutMs, label = 'task_timeout') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label}:${timeoutMs}ms`);
      err.code = 'TIMEOUT';
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

function normalizeErrorCode(err) {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toUpperCase();
  if (code === 'TIMEOUT' || msg.includes('timeout')) return 'TIMEOUT';
  if (msg.includes('api_blocked')) return 'API_BLOCKED';
  if (msg.includes('empty_room_list')) return 'EMPTY_ROOM_LIST';
  if (code.includes('ECONN') || code.includes('ENOTFOUND') || code.includes('ETIMEDOUT') || msg.includes('econn') || msg.includes('enotfound')) return 'NETWORK';
  if (msg.includes('429') || msg.includes('rate limit')) return 'RATE_LIMIT';
  if (msg.includes('403') || msg.includes('forbidden')) return 'FORBIDDEN';
  if (msg.includes('404') || msg.includes('not found')) return 'NOT_FOUND';
  if (msg.includes('500') || msg.includes('502') || msg.includes('503') || msg.includes('504')) return 'UPSTREAM_5XX';
  return code || 'SCRAPE_FAILED';
}

function normalizeErrorLayer(err) {
  const msg = String(err?.message || '');
  if (String(err?.code || '').toUpperCase() === 'EXPIRED') return 'QUEUE';
  if (msg.includes('SCRAPE_CHAIN_FAILED')) {
    if (msg.includes('CTRIP_BROWSER:')) return 'CTRIP';
    if (msg.includes('BROWSER:')) return 'BROWSER';
    if (msg.includes('URL_BROWSER:')) return 'URL_BROWSER';
    if (msg.includes('API_PC:')) return 'PC';
    if (msg.includes('API_HUAZHU:')) return 'HUAZHU';
    if (msg.includes('API_H5:')) return 'H5';
    return 'UNKNOWN';
  }
  if (msg.includes('ctrip_login_wall') || msg.includes('empty_room_list:ctrip_browser')) return 'CTRIP';
  if (msg.includes('API_HUAZHU') || msg.includes('HUAZHU')) return 'HUAZHU';
  if (msg.includes('browser_fallback') || msg.includes('data_not_ready') || msg.includes('BROWSER')) return 'BROWSER';
  if (msg.includes('URL_BROWSER')) return 'URL_BROWSER';
  if (msg.includes('API_PC') || msg.includes('PC(')) return 'PC';
  if (msg.includes('API_H5') || msg.includes('H5') || msg.includes('API_BLOCKED') || msg.includes('签名') || msg.includes('房价失败')) return 'H5';
  if (msg.includes('empty_room_list:url') || msg.includes('empty_room_list:browser')) return 'BROWSER';
  if (msg.includes('empty_room_list:h5')) return 'H5';
  if (msg.includes('empty_room_list:pc')) return 'PC';
  if (msg.includes('TIMEOUT')) return 'TIMEOUT';
  return 'UNKNOWN';
}

function isRetryableError(err) {
  const code = normalizeErrorCode(err);
  return ['TIMEOUT', 'NETWORK', 'RATE_LIMIT', 'UPSTREAM_5XX', 'EMPTY_ROOM_LIST', 'API_BLOCKED'].includes(code);
}

// 过期任务宽限期：checkIn 早于 N 天前仍会被执行，写入误导性历史数据（如进程中断多日的
// 僵尸 queued job）。默认 2 天，环境变量可调；0 表示不做过期拦截。
const SCRAPE_JOB_STALE_DAYS = Math.max(0, Number(process.env.SCRAPE_JOB_STALE_DAYS ?? 2));

/**
 * 判断 job 的 checkIn 是否已过期（超出宽限期）。checkIn 为空视为未过期。
 * @param {Object} job - ScrapeJob（checkIn 字符串 YYYY-MM-DD）
 * @returns {boolean}
 */
export function isScrapeJobExpired(job) {
  if (SCRAPE_JOB_STALE_DAYS <= 0) return false;
  const checkIn = String(job?.checkIn || '').trim();
  if (!checkIn) return false;
  const cutoff = dayjs().subtract(SCRAPE_JOB_STALE_DAYS, 'day').format('YYYY-MM-DD');
  return checkIn < cutoff;
}

let _scraper = null;
async function getScraper() {
  if (!_scraper) {
    const { HotelScraper } = await import('../lib/scraper.mjs');
    _scraper = new HotelScraper();
    await _scraper.init();
  }
  return _scraper;
}

// 启动时恢复僵尸采集任务：running 说明进程中断，退回 queued 由消费者重试；
// queued 本身就是合法待消费状态，不应清理。model 参数仅为测试注入。
export async function reapOrphanedScrapeJobs(model = ScrapeJob) {
  try {
    const res = await model.updateMany(
      { status: 'running' },
      {
        $set: {
          status: 'queued',
          startedAt: null,
          finishedAt: null,
          errorMessage: 'resumed_after_restart',
          errorCode: 'RESUMED',
          errorLayer: 'RESTART',
          channelUsed: '',
        },
      }
    );
    if (res?.modified) console.log(`[queue] 恢复 ${res.modified} 个中断任务到队列`);

    // 中断多日的 queued job checkIn 已过期，执行只会写入误导性历史数据，直接标 failed
    if (SCRAPE_JOB_STALE_DAYS > 0) {
      const cutoff = dayjs().subtract(SCRAPE_JOB_STALE_DAYS, 'day').format('YYYY-MM-DD');
      const expired = await model.updateMany(
        {
          status: 'queued',
          checkIn: { $ne: '', $lt: cutoff },
        },
        {
          $set: {
            status: 'failed',
            finishedAt: new Date(),
            errorMessage: `expired_queued_job: checkIn=${cutoff} 之前`,
            errorCode: 'EXPIRED',
            errorLayer: 'QUEUE',
            channelUsed: '',
          },
        }
      );
      if (expired?.modified) console.log(`[queue] 过期僵尸任务清理 ${expired.modified} 个（checkIn 早于 ${cutoff}）`);
      return (res?.modified || 0) + (expired?.modified || 0);
    }

    return res?.modified || 0;
  } catch (err) {
    console.error('[queue] 恢复中断任务失败:', err.message);
    return 0;
  }
}

function buildPointAdviceSections(advice = {}, snapshot = {}) {
  const basis = advice?.basis || {};
  const actionData = advice?.actionData || {};
  const nearby = Array.isArray(snapshot?.nearby) ? snapshot.nearby : [];
  const reasons = [];
  const actions = [];
  const risks = [];

  if (basis.volatility != null) reasons.push(`近7天价格波动约 ${basis.volatility}%。`);
  if (basis.roomSpread != null) reasons.push(`当前房型价差约 ${basis.roomSpread}%。`);
  if (basis.tightRate != null) reasons.push(`当前紧张库存房型占比约 ${basis.tightRate}%。`);
  if (basis.soldOutAvg != null) reasons.push(`近7天售罄率均值约 ${basis.soldOutAvg}%。`);
  if (basis.gapVsNearby != null) reasons.push(`相对竞争圈价差约 ${basis.gapVsNearby}%。`);
  if (!reasons.length) reasons.push('当前建议主要基于近7天价格、当前库存和竞争圈价差。');

  if (actionData.direction === 'up') {
    actions.push({ title: '提价动作', desc: `建议先小步提价 ${actionData.adjustPercent ?? 0}% 左右，再观察转化。` });
  } else if (actionData.direction === 'down') {
    actions.push({ title: '降价动作', desc: `当前偏高于竞争圈，建议按房型分层回调 ${actionData.adjustPercent ?? 0}% 左右。` });
  } else {
    actions.push({ title: '稳价动作', desc: '当前建议先稳价，重点观察库存去化与竞争圈变化。' });
  }

  if (basis.tightRate != null && basis.tightRate >= 50) {
    actions.push({ title: '控库存', desc: '当前紧张库存占比偏高，建议优先保价，不要过早放低价。' });
    risks.push('当前库存偏紧，如果没有同步保价，可能损失收益。');
  }

  if (basis.gapVsNearby != null && basis.gapVsNearby >= 10) {
    risks.push('当前价格高于竞争圈较多，要警惕转化流失。');
  }
  if (basis.gapVsNearby != null && basis.gapVsNearby <= -8) {
    actions.push({ title: '机会动作', desc: '当前明显低于竞争圈，存在适度提价窗口。' });
  }

  const weights = [
    { key: 'price_position', label: '价格定位', weight: 0.35, score: basis.gapVsNearby != null ? Math.min(100, Math.abs(Number(basis.gapVsNearby)) * 6) : 40 },
    { key: 'inventory_pressure', label: '库存压力', weight: 0.35, score: basis.tightRate != null ? Math.min(100, Number(basis.tightRate)) : 35 },
    { key: 'volatility', label: '波动率', weight: 0.15, score: basis.volatility != null ? Math.min(100, Number(basis.volatility) * 8) : 25 },
    { key: 'competition', label: '竞争圈信号', weight: 0.15, score: nearby.length ? 70 : 30 },
  ].map((x) => ({ ...x, weightedScore: Number((x.weight * x.score).toFixed(1)) }));

  return {
    basis: reasons,
    actions,
    risks,
    weights,
    references: {
      basis,
      reasonSignals: Array.isArray(actionData.reasonSignals) ? actionData.reasonSignals : [],
      llmMeta: advice?.llmMeta || null,
    },
  };
}

function buildAiAdvice(records, snapshot = {}) {
  if (!records.length) {
    return {
      summary: '近7天暂无可用采集数据。',
      trend: '建议保持当前监控频率，补齐样本后再评估。',
      inventory: '库存趋势数据不足。',
      action: '先保证连续采集，再调整价格策略。',
      generatedAt: new Date(),
    };
  }

  const prices = records.map(r => Number(r.minPrice || 0)).filter(v => v > 0);
  const first = prices[0] || 0;
  const last = prices[prices.length - 1] || 0;
  const avg = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0;
  const delta = first > 0 ? ((last - first) / first) * 100 : 0;

  const soldOutRates = records.map(r => Number(r.soldOutRate || 0)).filter(v => Number.isFinite(v));
  const soldOutAvg = soldOutRates.length ? Math.round(soldOutRates.reduce((a, b) => a + b, 0) / soldOutRates.length) : 0;

  const roomPrices = (snapshot.rooms || []).map(r => Number(r.minPrice || 0)).filter(v => v > 0);
  const roomMin = roomPrices.length ? Math.min(...roomPrices) : 0;
  const roomMax = roomPrices.length ? Math.max(...roomPrices) : 0;
  const roomSpread = roomMax > 0 && roomMin > 0 ? Math.round(((roomMax - roomMin) / roomMin) * 100) : 0;

  const stockRows = (snapshot.rooms || []).filter(r => Number.isFinite(Number(r.stock)));
  const tightRows = stockRows.filter(r => Number(r.stock) <= 2).length;
  const tightRate = stockRows.length ? Math.round((tightRows / stockRows.length) * 100) : 0;

  const nearbyPrices = (snapshot.nearby || []).map(n => Number(n.minPrice || 0)).filter(v => v > 0);
  const nearbyAvg = nearbyPrices.length ? Math.round(nearbyPrices.reduce((a, b) => a + b, 0) / nearbyPrices.length) : 0;
  const gapVsNearby = nearbyAvg > 0 && avg > 0 ? Math.round(((avg - nearbyAvg) / nearbyAvg) * 100) : 0;

  const variance = prices.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / prices.length;
  const volatility = avg > 0 ? (Math.sqrt(variance) / avg) * 100 : 0;

  const trend = delta >= 5
    ? `近7天价格整体上行（约 +${delta.toFixed(1)}%），房型价差约 ${roomSpread}%。`
    : delta <= -5
      ? `近7天价格整体下行（约 ${delta.toFixed(1)}%），房型价差约 ${roomSpread}%。`
      : `近7天价格整体平稳，房型价差约 ${roomSpread}%。`;

  const inventory = stockRows.length
    ? `当前时间点库存紧张房型占比约 ${tightRate}%，近7天平均售罄率约 ${soldOutAvg}%。`
    : `近7天平均售罄率约 ${soldOutAvg}%，当前时间点库存样本不足。`;

  const actionData = (() => {
    if (tightRate >= 50 || soldOutAvg >= 50) {
      return {
        level: 'high',
        direction: 'hold_or_up',
        adjustPercent: 0,
        inventoryAction: '控库存',
        reasonSignals: ['tightRate', 'soldOutAvg'],
      };
    }
    if (gapVsNearby <= -8) {
      return {
        level: 'medium',
        direction: 'up',
        adjustPercent: 3,
        inventoryAction: '稳库存',
        reasonSignals: ['gapVsNearby'],
      };
    }
    if (gapVsNearby >= 10) {
      return {
        level: 'medium',
        direction: 'down',
        adjustPercent: 3,
        inventoryAction: '促转化',
        reasonSignals: ['gapVsNearby'],
      };
    }
    return {
      level: 'normal',
      direction: 'hold',
      adjustPercent: 0,
      inventoryAction: '观察',
      reasonSignals: ['volatility', 'roomSpread'],
    };
  })();

  const action = actionData.direction === 'up'
    ? `建议：当前价格低于竞争圈较多，可小步提价 ${actionData.adjustPercent}%~5% 观察转化。`
    : actionData.direction === 'down'
      ? `建议：当前价格显著高于竞争圈，建议按房型分层回调约 ${actionData.adjustPercent}% 以提升转化。`
      : actionData.level === 'high'
        ? '建议：优先控库存与控折扣，保留高需求时段溢价空间。'
        : '建议：维持当前价格带，按房型价差做微调并持续观察库存去化。';

  const advice = {
    summary: `近7天均价约 ¥${avg}（样本 ${records.length} 条），竞争圈均价约 ¥${nearbyAvg || '-'}。`,
    trend,
    inventory,
    action,
    actionData,
    generatedAt: new Date(),
    sampleCount: records.length,
    basis: {
      volatility: Number(volatility.toFixed(1)),
      roomSpread,
      tightRate,
      soldOutAvg,
      nearbyAvg,
      gapVsNearby,
    },
  };

  return {
    ...advice,
    sections: buildPointAdviceSections(advice, snapshot),
  };
}

async function collectFuture7d(scraper, hotel, today) {
  const future = [];
  const hotelCtx = normalizeProviderContext(hotel);
  for (let i = 1; i <= 7; i++) {
    const checkIn = dayjs(today).add(i, 'day').format('YYYY-MM-DD');
    const checkOut = dayjs(checkIn).add(1, 'day').format('YYYY-MM-DD');

    try {
      const r = await scraper.fetchWithRetry(
        {
          id: hotel.hotelId,
          hotelId: hotel.hotelId,
          userId: String(hotel.userId || ''), // T4：per-user 登录态采集
          providerId: hotelCtx.providerId,
          providerHotelId: hotelCtx.providerHotelId,
          name: hotel.name,
          city: hotel.city || '',
          cityCode: hotel.cityCode || '',
          brandCode: hotel.brandCode || '',
          address: hotel.address || '',
          lat: hotel.lat ?? null,
          lng: hotel.lng ?? null,
          detailUrl: hotel.detailUrl || buildHotelDetailUrl(hotel.hotelId, { providerId: hotelCtx.providerId, providerHotelId: hotelCtx.providerHotelId }),
          rateUrl: hotel.rateUrl || '',
        },
        checkIn,
        checkOut,
        1
      );
      if (!r?.ok || !r?.data?.rooms) continue;

      const rooms = (r.data.rooms || []).map(x => {
        const rates = x.rates || [];
        const prices = rates.map(rt => Number(rt.price || 0)).filter(v => v > 0);
        const quotaCandidates = [
          Number(x.maxRoom),
          Number(x.stock),
          ...rates.map(rt => Number(rt.quota ?? rt.stock ?? 0)),
        ].filter(v => Number.isFinite(v));
        const stock = quotaCandidates.length ? Math.max(...quotaCandidates) : 0;
        return {
          name: x.roomType || x.roomName || x.name || '未命名房型',
          minPrice: prices.length ? Math.min(...prices) : 0,
          stock,
          status: calcStatus(stock),
        };
      }).filter(x => x.minPrice > 0 || Number.isFinite(x.stock));

      const priceRows = rooms.filter(x => Number(x.minPrice) > 0).map(x => x.minPrice);
      const stockRows = rooms.map(x => Number(x.stock)).filter(v => Number.isFinite(v) && v >= 0);
      const soldOut = rooms.filter(x => x.status === '售罄').length;

      future.push({
        date: checkIn,
        minPrice: priceRows.length ? Math.min(...priceRows) : 0,
        avgPrice: priceRows.length ? Math.round(priceRows.reduce((a, b) => a + b, 0) / priceRows.length) : 0,
        maxPrice: priceRows.length ? Math.max(...priceRows) : 0,
        totalAvailableRooms: stockRows.length ? stockRows.reduce((a, b) => a + b, 0) : null,
        soldOutRate: rooms.length ? Math.round((soldOut / rooms.length) * 100) : null,
        rooms,
      });
    } catch {}
  }
  return future;
}

// 竞争圈价格采集：主采成功后派生为统一队列中的 competitor job。
// 锦江系 API 不返回附近酒店价，竞争圈价由该 job 逐家采集；华住系 snapshot.nearby 有价时由派生逻辑跳过。
// 同一轮调度内同一酒店+竞争圈配置的结果缓存，避免共享主采为多个订阅用户重复请求。
const _competitorPriceCache = new Map();
const COMPETITOR_CACHE_TTL_MS = 10 * 60 * 1000; // 10 分钟，与一轮调度周期对齐

async function collectCompetitorPrices(user, hotel, savedRecord, snapshot, options = {}) {
  try {
    const hotelCtx = normalizeProviderContext(hotel);
    const checkIn = savedRecord?.date || dayjs().format('YYYY-MM-DD');
    const checkOut = dayjs(checkIn).add(1, 'day').format('YYYY-MM-DD');

    const monitorConfig = await MonitorList.findOne({ userId: user._id, hotelId: hotel.hotelId }).lean();
    const entitlements = await getUserEntitlements(user);
    const competitorLimit = Number(entitlements?.competitorLimit) || 3;
    let selectedCompetitors = Array.isArray(monitorConfig?.competitorHotels) ? monitorConfig.competitorHotels.slice(0, competitorLimit) : [];
    const requestedIds = Array.isArray(options.competitorHotelIds)
      ? options.competitorHotelIds.map(String).filter(Boolean)
      : [];
    if (requestedIds.length) {
      selectedCompetitors = requestedIds.map((id) => (
        selectedCompetitors.find((row) => String(row.hotelId || row.providerHotelId) === id)
        || { hotelId: id, providerHotelId: id, providerId: hotelCtx.providerId, name: '' }
      ));
    }

    // snapshot.nearby 已带价（华住系）直接复用，无需补采
    const snapshotNearbyHasPrice = Array.isArray(snapshot?.nearby)
      && snapshot.nearby.some(n => Number(n.minPrice ?? n.lowestPrice ?? n.price ?? 0) > 0);
    if (snapshotNearbyHasPrice && !selectedCompetitors.length) return;

    let nearby = Array.isArray(snapshot?.nearby) ? snapshot.nearby : [];

    if (selectedCompetitors.length) {
      nearby = selectedCompetitors.map((n) => ({
        hotelId: n.hotelId || '',
        providerId: n.providerId || hotelCtx.providerId,
        providerHotelId: n.providerHotelId || '',
        cityCode: n.cityCode || '',
        name: n.name || '',
        minPrice: null,
        distance: normalizeProviderDistanceMeters(n.providerId || hotelCtx.providerId, n.distance),
      }));
    } else if (!nearby.length) {
      const lat = hotel?.lat ?? snapshot?.lat ?? null;
      const lng = hotel?.lng ?? snapshot?.lng ?? null;
      const inferredCity = (hotel.city && String(hotel.city).trim())
        || (String(snapshot?.address || '').match(/([^省市]{1,8}市)/)?.[1] || '')
        || (String(snapshot?.address || '').match(/^(北京|上海|天津|重庆)/)?.[1] || '');
      if (lat != null && lng != null) {
        try {
          const nearbyRows = await searchNearbyCrossBrand({
            // 跨品牌：本店品牌参考店检索 + 其他品牌 geo 检索
            lat,
            lng,
            radiusKm: 3,
            city: inferredCity,
            cityCode: hotel.cityCode || '',
            providerId: hotelCtx.providerId,
            providerHotelId: hotelCtx.providerHotelId,
            hotelId: hotelCtx.hotelId,
          });
          nearby = (nearbyRows || []).map(n => ({
            hotelId: n.hotelId || '',
            providerId: n.providerId || hotelCtx.providerId,
            providerHotelId: n.providerHotelId || '',
            cityCode: n.cityCode || '',
            name: n.name || '',
            minPrice: n.price || n.minPrice || null,
            distance: normalizeProviderDistanceMeters(n.providerId || hotelCtx.providerId, n.distance),
          }));
        } catch {}
      }
    }

    nearby = (nearby || [])
      .filter(n => (n.hotelId || '') !== hotel.hotelId)
      .sort((a, b) => Number(a.distance ?? 999999) - Number(b.distance ?? 999999))
      .slice(0, competitorLimit);

    if (!nearby.length) return;

    // 本轮缓存命中：同酒店同竞争圈配置已采过，直接复用结果写回，不重复 fetchWithRetry
    const cacheKey = `${hotel.hotelId}|${nearby.map(n => n.hotelId).filter(Boolean).sort().join(',')}`;
    const cached = _competitorPriceCache.get(cacheKey);
    if (cached) {
      const cachedPricedCount = cached.filter(n => Number(n.minPrice) > 0).length;
      if (!cachedPricedCount) {
        _competitorPriceCache.delete(cacheKey);
      } else {
        await MonitorList.findOneAndUpdate(
          { userId: user._id, hotelId: hotel.hotelId },
          { nearbyHotelIds: cached.map(n => n.hotelId).filter(Boolean) }
        );
        const since7d = dayjs().subtract(6, 'day').format('YYYY-MM-DD');
        const latest7d = await ScrapeRecord.find(
          { userId: user._id, hotelId: hotel.hotelId, date: { $gte: since7d } },
          { minPrice: 1, soldOutRate: 1, date: 1, scrapedAt: 1 },
          { sort: { date: 1, scrapedAt: 1 } }
        ).lean();
        const pointAdvice = buildAiAdvice(latest7d, { rooms: savedRecord?.rooms || [], nearby: cached });
        await ScrapeRecord.findByIdAndUpdate(savedRecord._id, { nearby: cached, pointAdvice });
        console.log(`[scrape] ♻️ ${hotel.name} 竞争圈补采命中缓存 nearby:${cached.length}`);

        // v2 M3：缓存命中分支同样触发对比预警（竞对数据本轮已落库或已存在）
        // v2 M4：失效 compare 聚合缓存（竞对数据更新，溢价/走势/库存需重算）
        try {
          await cacheDel(`compare:${String(user._id)}:${String(hotel.hotelId)}`);
        } catch {}
        try {
          await checkCompareAlerts(user._id, hotel.hotelId, savedRecord);
        } catch (err) {
          console.error('[scrape] 对比预警评估失败:', err?.message || err);
        }
        return cached;
      }
    }

    const scraper = await getScraper();
    for (const n of nearby) {
      if (n.minPrice != null && Number(n.minPrice) > 0) continue;
      if (!n.hotelId) continue;
      try {
        const nr = await scraper.fetchWithRetry(
          {
            id: n.hotelId,
            hotelId: n.hotelId,
            userId: String(user._id), // T4：竞对采集也走 per-user 登录态（会话归属 = 任务归属人）
            providerId: n.providerId || hotelCtx.providerId,
            providerHotelId: n.providerHotelId || '',
            name: n.name || '',
            city: hotel.city || '',
            cityCode: n.cityCode || hotel.cityCode || '',
            detailUrl: buildHotelDetailUrl(n.hotelId, { providerId: n.providerId || hotelCtx.providerId, providerHotelId: n.providerHotelId || '' }),
          },
          checkIn,
          checkOut,
          1
        );
        if (nr?.ok && nr?.data?.rooms) {
          const rates = (nr.data.rooms || []).flatMap((r) => (r.rates || []).map(rt => Number(rt.price || 0))).filter(v => v > 0);
          n.minPrice = rates.length ? Math.min(...rates) : null;
          // v2.0：房型明细不再丢弃——与主采同口径归一化，缓存携带完整结果供跨用户复用
          n.rooms = (nr.data.rooms || []);
        }
      } catch {}
    }

    // v2.0：竞对落库（同日 upsert）——有 rooms 才落库，跨日自然形成走势序列
    for (const n of nearby) {
      const compHotelId = String(n.hotelId || '');
      if (!compHotelId || !Array.isArray(n.rooms) || !n.rooms.length) continue;
      try {
        const stats = buildRoomsStats(n.rooms);
        if (!stats.rooms.length) continue;
        const today = savedRecord?.date || dayjs().format('YYYY-MM-DD');
        await ScrapeRecord.findOneAndUpdate(
          { userId: user._id, hotelId: compHotelId, date: today },
          {
            $set: {
              providerId: n.providerId || hotelCtx.providerId,
              providerHotelId: n.providerHotelId || '',
              hotelName: n.name || '',
              checkIn,
              checkOut,
              minPrice: stats.minPrice,
              avgPrice: stats.avgPrice,
              maxPrice: stats.maxPrice,
              soldOutRate: stats.soldOutRate,
              rooms: stats.rooms,
              scrapedAt: new Date(),
            },
            $setOnInsert: { futurePrices: [] },
          },
          { upsert: true }
        );
        console.log(`[scrape] 🏪 ${n.name} 竞对落库 rooms:${stats.rooms.length}`);
      } catch (err) {
        // 失败隔离：单家竞对落库失败不阻断其他家与 nearby 写回
        console.error(`[scrape] 竞对落库失败 ${compHotelId}:`, err?.message || err);
      }
    }

    // 写入本轮缓存，供同一酒店的其他订阅用户复用
    _competitorPriceCache.set(cacheKey, nearby);
    setTimeout(() => _competitorPriceCache.delete(cacheKey), COMPETITOR_CACHE_TTL_MS);

    // v2 M3：竞对房型数据已落库，数据最新鲜——触发对比类预警（失败不阻断）
    try {
      await checkCompareAlerts(user._id, hotel.hotelId, savedRecord);
    } catch (err) {
      console.error('[scrape] 对比预警评估失败:', err?.message || err);
    }

    // v2 M3：竞对房型数据已落库，数据最新鲜——触发对比类预警（失败不阻断）
    // v2 M4：失效 compare 聚合缓存
    try {
      await cacheDel(`compare:${String(user._id)}:${String(hotel.hotelId)}`);
    } catch {}
    try {
      await checkCompareAlerts(user._id, hotel.hotelId, savedRecord);
    } catch (err) {
      console.error('[scrape] 对比预警评估失败:', err?.message || err);
    }

    await MonitorList.findOneAndUpdate(
      { userId: user._id, hotelId: hotel.hotelId },
      { nearbyHotelIds: nearby.map(n => n.hotelId).filter(Boolean) }
    );

    const since7d = dayjs().subtract(6, 'day').format('YYYY-MM-DD');
    const latest7d = await ScrapeRecord.find(
      { userId: user._id, hotelId: hotel.hotelId, date: { $gte: since7d } },
      { minPrice: 1, soldOutRate: 1, date: 1, scrapedAt: 1 },
      { sort: { date: 1, scrapedAt: 1 } }
    ).lean();

    const pointAdvice = buildAiAdvice(latest7d, { rooms: savedRecord?.rooms || [], nearby });

    await ScrapeRecord.findByIdAndUpdate(savedRecord._id, { nearby, pointAdvice });
    const pricedCount = nearby.filter(n => Number(n.minPrice) > 0).length;
    if (!pricedCount) throw new Error('competitor_prices_empty');
    console.log(`[scrape] 🔄 ${hotel.name} 竞争圈补采完成 nearby:${nearby.length} 有价:${pricedCount}`);
    return nearby;
  } catch (err) {
    console.error(`[scrape] ⚠️ ${hotel?.name || hotel?.hotelId || 'hotel'} 竞争圈补采失败:`, err?.message || err);
    throw err;
  }
}

async function fetchHotelSnapshot(hotel, { manual, checkIn, checkOut, jobIds = [] }) {
  const scraper = await getScraper();
  const hotelCtx = normalizeProviderContext(hotel);
  const maxAttempts = manual ? 1 : Math.max(1, SCHEDULER_RETRY_MAX + 1);
  let fetchRetryUsed = 0;
  let result = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      result = await withTimeout(
        scraper.fetchWithRetry(
          {
            id: hotel.hotelId,
            hotelId: hotel.hotelId,
            userId: String(hotel.userId || ''), // T4：per-user 登录态采集（哪个用户绑定，就用谁的登录态）
            providerId: hotelCtx.providerId,
            providerHotelId: hotelCtx.providerHotelId,
            name: hotel.name,
            city: hotel.city,
            cityCode: hotel.cityCode || '',
            brandCode: hotel.brandCode || '',
            address: hotel.address || '',
            lat: hotel.lat ?? null,
            lng: hotel.lng ?? null,
            detailUrl: hotel.detailUrl || buildHotelDetailUrl(hotel.hotelId, { providerId: hotelCtx.providerId, providerHotelId: hotelCtx.providerHotelId }),
            rateUrl: hotel.rateUrl || '',
            roomCount: hotel.roomCount || null,
            renovationTime: hotel.renovationTime || '',
            allowPcFallback: manual === true && hotelCtx.providerId === 'jinjiang',
          },
          checkIn,
          checkOut,
          manual ? 1 : 0
        ),
        SCRAPE_TASK_TIMEOUT_MS,
        'scrape_fetch'
      );

      if (!result?.ok) {
        const scrapeErr = new Error(result?.error || 'SCRAPE_FAILED');
        scrapeErr.code = normalizeErrorCode(scrapeErr);
        if (result?.meta) {
          scrapeErr.channelUsed = result.meta.channelUsed || '';
          scrapeErr.channelChain = Array.isArray(result.meta.channelChain) ? result.meta.channelChain : [];
          scrapeErr.cooldownHit = result.meta.cooldownHit === true;
        }
        // T4：会话类错误码透传（CTRY 携程 fail-fast 预检：CTRIP_LOGIN_WALL/CTRIP_NO_SESSION）
        if (result?.meta?.authCode) {
          scrapeErr.code = result.meta.authCode;
          scrapeErr.authCode = result.meta.authCode;
        }
        throw scrapeErr;
      }

      fetchRetryUsed = attempt - 1;
      break;
    } catch (fetchErr) {
      const code = normalizeErrorCode(fetchErr);
      const canRetry = !manual && attempt < maxAttempts && isRetryableError(fetchErr);

      if (!canRetry) throw fetchErr;

      await Promise.all(jobIds.map((jobId) => ScrapeJob.findByIdAndUpdate(jobId, {
        retryCount: attempt,
        errorCode: code,
        errorMessage: `[retry-${attempt}] ${fetchErr?.message || String(fetchErr)}`,
      }).catch(() => {})));

      await sleep(Math.min(5000, 1200 * attempt));
    }
  }

  return { data: result.data, fetchRetryUsed };
}

// v2.0：房型归一化 + 统计公共口径，主采与竞对落库共用，避免两处漂移
// 同时兼容采集器原始房型（带 rates[]）与已归一化房型（minPrice/stock 平铺）
export function buildRoomsStats(rawRooms) {
  const rooms = (rawRooms || []).map((r) => {
    const hasRates = Array.isArray(r.rates) && r.rates.length > 0;
    const name = r.roomType || r.roomName || r.name || '';
    const area = r.area || '';
    const minPrice = hasRates
      ? (() => { const ps = (r.rates || []).map((rt) => rt.price).filter((p) => p > 0); return ps.length ? Math.min(...ps) : 0; })()
      : Math.max(0, Number(r.minPrice) || 0);
    const stock = hasRates
      ? (r.maxRoom ?? r.stock ?? (r.rates[0]?.quota ?? 0))
      : Math.max(0, Number(r.stock ?? 0) || 0);
    return { name, area, minPrice, stock, status: calcStatus(stock) };
  });

  const prices = rooms.map((r) => r.minPrice).filter((p) => p > 0);
  const minPrice = prices.length ? Math.min(...prices) : 0;
  const avgPrice = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0;
  const maxPrice = prices.length ? Math.max(...prices) : 0;
  const soldOut = rooms.filter((r) => r.status === '售罄').length;
  const soldOutRate = rooms.length ? Math.round((soldOut / rooms.length) * 100) : 0;
  return { rooms, minPrice, avgPrice, maxPrice, soldOutRate };
}

async function persistSuccessfulScrape({ user, hotel, job, data, fetchRetryUsed, today, checkIn, checkOut, manual: _manual, markJobSuccess = true, spawnChildren = true }) {
  const hotelCtx = normalizeProviderContext(hotel);
  const { rooms, minPrice, avgPrice, maxPrice, soldOutRate } = buildRoomsStats(data.rooms || []);

  const roomCount = Number(data?.roomCount || data?.hotelInfo?.roomCount || data?.base?.roomCount || 0) || null;
  const renovationTime = String(data?.renovationTime || data?.hotelInfo?.renovationTime || data?.base?.renovationTime || '').trim();

  await MonitorList.findOneAndUpdate(
    { userId: user._id, hotelId: hotel.hotelId },
    {
      providerId: hotelCtx.providerId,
      providerHotelId: hotelCtx.providerHotelId,
      ...(roomCount ? { roomCount } : {}),
      ...(renovationTime ? { renovationTime } : {}),
      ...(data?.brandCode ? { brandCode: String(data.brandCode).trim() } : {}),
      ...(data?.address ? { address: String(data.address).trim() } : {}),
      ...(data?.hotelName ? { name: String(data.hotelName).trim() } : {}),
      ...(data?.lat != null ? { lat: Number(data.lat) } : {}),
      ...(data?.lng != null ? { lng: Number(data.lng) } : {}),
      detailUrl: hotel.detailUrl || buildHotelDetailUrl(hotel.hotelId, { providerId: hotelCtx.providerId, providerHotelId: hotelCtx.providerHotelId }),
      metaUpdatedAt: new Date(),
    }
  );

  // 快照 nearby 截断上限：按用户套餐的竞争圈上限
  const nearbyEntitlements = await getUserEntitlements(user);
  const nearbyLimit = Number(nearbyEntitlements?.competitorLimit) || 3;
  const nearby = Array.isArray(data?.nearby)
    ? (data.nearby || [])
        .filter(n => (n.hotelId || n.id || '') !== hotel.hotelId)
        .slice(0, nearbyLimit)
        .map((n) => ({
          hotelId: n.hotelId || n.id || '',
          providerId: n.providerId || hotelCtx.providerId,
          providerHotelId: n.providerHotelId || '',
          cityCode: n.cityCode || '',
          name: n.name || n.hotelName || '',
          minPrice: n.minPrice ?? n.lowestPrice ?? n.price ?? null,
          distance: normalizeProviderDistanceMeters(n.providerId || hotelCtx.providerId, n.distance ?? n.dis ?? null),
        }))
    : [];

  const saved = await ScrapeRecord.create({
    userId: user._id,
    hotelId: hotel.hotelId,
    providerId: hotelCtx.providerId,
    providerHotelId: hotelCtx.providerHotelId,
    hotelName: hotel.name,
    hotelMeta: {
      roomCount: roomCount ?? hotel.roomCount ?? null,
      renovationTime: renovationTime || hotel.renovationTime || '',
    },
    date: today,
    checkIn,
    checkOut,
    minPrice,
    avgPrice,
    maxPrice,
    soldOutRate,
    rooms,
    futurePrices: [],
    nearby,
    raw: data,
    scrapedAt: new Date(),
  });

  if (markJobSuccess) {
    const finishedAt = new Date();
    await ScrapeJob.findByIdAndUpdate(job._id, {
      status: 'success',
      finishedAt,
      durationMs: finishedAt - job.queuedAt,
      scrapeRecordId: saved._id,
      retryCount: fetchRetryUsed,
      errorMessage: '',
      errorCode: '',
      errorLayer: '',
      channelUsed: String(data?._channelUsed || data?.source || '').toUpperCase() || 'UNKNOWN',
      channelChain: Array.isArray(data?._channelChain) ? data._channelChain : (data?.source ? [String(data.source).toUpperCase()] : []),
      cooldownHit: data?._cooldownHit === true,
    });
  }

  console.log(`[scrape] ✅ ${hotel.name} 主采完成 最低价:${minPrice}`);

  if (spawnChildren) {
    const hasCompetitorJob = await spawnCompetitorJob(job, user, hotel, saved, data);
    await spawnFuture7dJob(job, user, hotel, [saved]);
    // 无竞对配置时主采即终态，此处直接触发采集播报；
    // 有竞对配置时由 executeCompetitorJob 补采完成后统一播报（含竞对比较）
    if (!hasCompetitorJob) {
      import('./scrapeReportService.mjs')
        .then(m => m.fireScrapeReport(user._id, hotel.hotelId, undefined, saved._id))
        .catch(e => console.error('[scrapeReport]', e.message));
    }
  }

  // AI 日报：每次主采后调用一次，服务内部自行门控
  // （北京时间 14:00 后 + 当天该店未推过），无需调用方判断。
  import('./aiDailyReportService.mjs')
    .then(m => m.generateDailyReport(user._id, hotel.hotelId))
    .catch(e => console.error('[dailyReport]', e.message));

  checkAlerts(user._id, hotel.hotelId, {
    _id: saved._id,
    hotelName: hotel.name,
    minPrice,
    avgPrice,
    maxPrice,
    soldOutRate,
    rooms,
    nearby,
    date: today,
    scrapedAt: saved.scrapedAt,
  }).catch(e => console.error('[alert]', e.message));

  return { saved, minPrice };
}

/**
 * 触发指定用户+酒店列表的采集
 * 改为入队统一队列，由消费者按 provider 并发执行。
 * manual 触发时返回 jobIds，调用方可通过 waitForJobCompletion 等待。
 * @param {Object} user
 * @param {Array} hotels
 * @param {Object} options
 * @param {boolean} options.manual 手动触发（true 时 priority=1 插队）
 * @returns {Promise<Array<string>>} jobIds（manual 时供调用方等待）
 */
export async function triggerScrape(user, hotels, options = {}) {
  const { manual = false } = options;
  if (!(await checkScrapeWindowAsync())) {
    console.log('[scrape] 当前在暂停窗口（按 SystemConfig 配置），跳过');
    return [];
  }
  if (SCRAPE_QUEUE_DISABLED) return [];
  const { enqueueScrapeJob } = await import('./scrapeQueue.mjs');
  const today = dayjs().format('YYYY-MM-DD');
  const checkOut = dayjs(today).add(1, 'day').format('YYYY-MM-DD');

  const jobIds = [];
  for (const hotel of hotels) {
    const hotelCtx = normalizeProviderContext(hotel);
    const job = await enqueueScrapeJob({
      userId: user._id,
      hotelId: hotel.hotelId,
      hotelName: hotel.name || hotel.hotelName || '',
      source: options.source || (manual ? 'manual' : 'scheduler'),
      jobType: 'main',
      providerId: hotelCtx.providerId,
      priority: manual ? 1 : 0,
      checkIn: today,
      checkOut,
    });
    jobIds.push(String(job._id));
  }
  return jobIds;
}

/**
 * 对同一家酒店创建一个共享主采 job，消费者只向供应商请求一次，结果分发给所有订阅用户。
 */
export async function triggerSharedScrape(subscribers, sharedHotel, options = {}) {
  const { manual = false } = options;
  if (!Array.isArray(subscribers) || !subscribers.length) return { jobIds: [], subscriberKeys: [] };

  const { enqueueScrapeJob } = await import('./scrapeQueue.mjs');
  const today = dayjs().format('YYYY-MM-DD');
  const checkOut = dayjs(today).add(1, 'day').format('YYYY-MM-DD');
  const seedHotel = sharedHotel || subscribers[0].hotel;
  const hotelCtx = normalizeProviderContext(seedHotel);
  const primary = subscribers[0];
  const sharedUserIds = subscribers.map(s => s.user?._id).filter(Boolean);

  const job = await enqueueScrapeJob({
    userId: primary.user._id,
    hotelId: seedHotel.hotelId,
    hotelName: seedHotel.name || seedHotel.hotelName || '',
    source: options.source || (manual ? 'manual' : 'scheduler'),
    jobType: 'main',
    providerId: hotelCtx.providerId,
    sharedUserIds,
    priority: manual ? 1 : 0,
    checkIn: today,
    checkOut,
  });

  return {
    jobIds: [String(job._id)],
    subscriberKeys: subscribers.map(s => `${s.user._id}_${s.hotel.hotelId}`),
  };
}

function calcStatus(stock) {
  if (stock === 0) return '售罄';
  if (stock <= 2) return '紧张';
  if (stock <= 5) return '偏少';
  return '充足';
}

// ============ 队列消费者执行器（由 scrapeQueue.mjs 的 _executeJob 调用） ============

export { normalizeErrorCode, normalizeErrorLayer };

/**
 * 执行主采 job：拉取酒店价格快照 + 持久化 + 派生竞争圈/未来7天 job
 * job 已由消费者标记为 running，此处执行业务逻辑，成功/失败由消费者置终态
 */
export async function executeMainJob(job) {
  const subscriberIds = Array.isArray(job.sharedUserIds) && job.sharedUserIds.length
    ? job.sharedUserIds
    : [job.userId];

  const monitorRows = await MonitorList.find({
    userId: { $in: subscriberIds },
    hotelId: job.hotelId,
    isActive: true,
  }).lean();
  if (!monitorRows.length) throw new Error(`monitor_not_found: ${job.hotelId}`);

  const seedHotel = monitorRows[0];
  const today = job.checkIn || dayjs().format('YYYY-MM-DD');
  const checkOut = job.checkOut || dayjs(today).add(1, 'day').format('YYYY-MM-DD');
  const manual = job.source === 'manual' || job.source === 'monitor_add';

  const { data, fetchRetryUsed } = await fetchHotelSnapshot(
    { ...seedHotel, hotelId: seedHotel.hotelId },
    { manual, checkIn: today, checkOut, jobIds: [job._id] },
  );

  const persisted = [];
  for (const hotel of monitorRows) {
    const user = { _id: hotel.userId };
    const result = await persistSuccessfulScrape({
      user,
      hotel: { ...hotel, hotelId: hotel.hotelId },
      job,
      data,
      fetchRetryUsed,
      today,
      checkIn: today,
      checkOut,
      manual,
      markJobSuccess: false,
      spawnChildren: false,
    });
    persisted.push({ user, hotel, saved: result.saved });
  }

  // 共享主采只生成一条主 job；记录第一条 ScrapeRecord 作为摘要
  const finishedAt = new Date();
  await ScrapeJob.findByIdAndUpdate(job._id, {
    status: 'success',
    finishedAt,
    durationMs: finishedAt - new Date(job.queuedAt),
    scrapeRecordId: persisted[0]?.saved?._id || null,
    retryCount: fetchRetryUsed,
    errorMessage: '',
    errorCode: '',
    errorLayer: '',
    channelUsed: String(data?._channelUsed || data?.source || '').toUpperCase() || 'UNKNOWN',
    channelChain: Array.isArray(data?._channelChain) ? data._channelChain : (data?.source ? [String(data.source).toUpperCase()] : []),
    cooldownHit: data?._cooldownHit === true,
  });

  // 每个订阅用户可能有自己的竞争圈配置，分别派生子 job；供应商主采请求仍只执行一次
  for (const row of persisted) {
    await spawnCompetitorJob(job, row.user, row.hotel, row.saved, data);
  }

  // future7d 只派生一次，绑定所有订阅用户的 ScrapeRecord
  const allRecords = persisted.map(r => r.saved).filter(Boolean);
  if (allRecords.length) {
    await spawnFuture7dJob(job, persisted[0].user, persisted[0].hotel, allRecords);
  }
}

/**
 * 执行竞争圈 job：按 parentJobId 找到主采 ScrapeRecord，采集 3 家竞争酒店价格写回 nearby
 */
export async function executeCompetitorJob(job) {
  const user = { _id: job.userId };
  const hotel = await MonitorList.findOne({ userId: job.userId, hotelId: job.hotelId }).lean();
  if (!hotel) throw new Error(`monitor_not_found: ${job.hotelId}`);

  // 找主采 ScrapeRecord（parentJobId 关联的主采 job 的 scrapeRecordId）
  const parentJob = await ScrapeJob.findById(job.parentJobId).lean();
  let savedRecord = job.targetScrapeRecordId
    ? await ScrapeRecord.findById(job.targetScrapeRecordId).lean()
    : null;
  if (!savedRecord && parentJob?.scrapeRecordId) {
    savedRecord = await ScrapeRecord.findById(parentJob.scrapeRecordId).lean();
  }
  // 兼容旧 job：找当天最新一条
  if (!savedRecord) {
    savedRecord = await ScrapeRecord.findOne({ userId: job.userId, hotelId: job.hotelId, date: job.checkIn })
      .sort({ scrapedAt: -1 }).lean();
  }
  if (!savedRecord) throw new Error('parent_scrape_record_not_found');

  await collectCompetitorPrices(
    user,
    { ...hotel, hotelId: hotel.hotelId },
    savedRecord,
    {},
    { competitorHotelIds: job.competitorHotelIds || [] },
  );

  // 竞对补采完成 → 统一触发采集播报（此时 nearby 已回填实时价，播报含竞对比较）
  import('./scrapeReportService.mjs')
    .then(m => m.fireScrapeReport(job.userId, job.hotelId, undefined, savedRecord._id))
    .catch(e => console.error('[scrapeReport]', e.message));
}

/**
 * 执行未来7天 job：采集一次，结果写回所有目标 ScrapeRecord
 */
export async function executeFuture7dJob(job) {
  const hotel = await MonitorList.findOne({ userId: job.userId, hotelId: job.hotelId }).lean();
  if (!hotel) throw new Error(`monitor_not_found: ${job.hotelId}`);

  const today = job.checkIn || dayjs().format('YYYY-MM-DD');
  const scraper = await getScraper();
  const futurePrices = await collectFuture7d(scraper, { ...hotel, hotelId: hotel.hotelId }, today);

  // 归一化目标集合：targetScrapeRecordIds → targetScrapeRecordId → parentJob.scrapeRecordId
  const parentJob = job.parentJobId ? await ScrapeJob.findById(job.parentJobId).lean() : null;
  const rawIds = Array.isArray(job.targetScrapeRecordIds) && job.targetScrapeRecordIds.length
    ? job.targetScrapeRecordIds
    : (job.targetScrapeRecordId ? [job.targetScrapeRecordId] : []);
  const targetIds = (rawIds.length ? rawIds : (parentJob?.scrapeRecordId ? [parentJob.scrapeRecordId] : []))
    .map(id => String(id))
    .filter((id, i, arr) => arr.indexOf(id) === i);

  if (!targetIds.length) throw new Error('no_target_scrape_record');

  // 逐条写回，单独捕获异常
  let successCount = 0, failureCount = 0;
  const errors = [];
  for (const rid of targetIds) {
    try {
      const updated = await ScrapeRecord.findByIdAndUpdate(rid, { futurePrices });
      if (!updated) throw new Error('scrape_record_not_found');
      successCount++;
    } catch (e) {
      failureCount++;
      if (errors.length < 10) errors.push({ recordId: rid, message: e.message });
    }
  }

  // 保存统计字段
  await ScrapeJob.findByIdAndUpdate(job._id, {
    writeSuccessCount: successCount,
    writeFailureCount: failureCount,
    writeErrors: errors,
  });

  console.log(`[queue] 📅 ${hotel.name} 未来7天采完 future:${futurePrices.length} targets:${targetIds.length} success:${successCount} failed:${failureCount}`);

  // 全部写回失败：抛异常让 job 失败并重试
  if (successCount === 0) {
    throw new Error(`future7d_all_writeback_failed: ${failureCount} targets`);
  }
}

/**
 * 主采成功后派生竞争圈 job（按每用户配置分别派生）
 */
async function spawnCompetitorJob(job, user, hotel, savedRecord) {
  const { enqueueCompetitorJob } = await import('./scrapeQueue.mjs');
  const monitorConfig = await MonitorList.findOne({ userId: user._id, hotelId: hotel.hotelId }).lean();
  const competitorHotels = Array.isArray(monitorConfig?.competitorHotels) ? monitorConfig.competitorHotels : [];
  const competitorHotelIds = competitorHotels.map(c => c.hotelId).filter(Boolean);

  // v2.0：取消 snapshot.nearby 自带价的短路——华住系 nearby 快照只用于回填 nearby 实时价，
  // 竞对房型明细仍必须独立采集并落库（下钻页/走势依赖它）。
  if (competitorHotelIds.length) {
    await enqueueCompetitorJob(job, user, hotel, savedRecord, competitorHotelIds);
    return true;
  }
  return false;
}

/**
 * 主采成功后派生 future7d job（只创建一个，绑定所有订阅用户记录）
 */
async function spawnFuture7dJob(job, user, hotel, savedRecords) {
  const { enqueueFuture7dJob } = await import('./scrapeQueue.mjs');

  // 任一记录缺 futurePrices 即需采集
  const needCollect = await Promise.all(
    savedRecords.map(r =>
      ScrapeRecord.exists({
        _id: r._id,
        futurePrices: { $exists: true, $ne: [] },
      })
    )
  );
  const allHaveFuture = needCollect.every(Boolean);
  if (allHaveFuture) return;

  await enqueueFuture7dJob(job, user, hotel, savedRecords);
}
