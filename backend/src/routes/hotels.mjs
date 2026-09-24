// src/routes/hotels.mjs - 酒店搜索与竞品列表
import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';
import MonitorList from '../models/MonitorList.mjs';
import { searchHotels, searchNearby } from '../services/hotelSearch.mjs';
import { triggerScrape } from '../services/scrapeService.mjs';
import { opLog } from '../middleware/logger.mjs';
import { getUserEntitlements } from '../services/entitlements.mjs';
import { normalizeProviderContext, normalizeProviderId } from '../services/providerCatalog.mjs';
import {
  normalizeCompetitorResponseState,
  normalizeCompetitorRows,
  normalizeNearbyCandidateRows,
} from '../services/nearbyContext.mjs';
import { searchGeoHotels } from '../services/geoHotelSearch.mjs';
import { buildHotelDetailUrl } from '../utils/hotel-url.mjs';
import dayjs from 'dayjs';

const router = Router();

export function parseRefreshFlag(value) {
  const text = String(value || '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'on'].includes(text);
}

export function shouldRefreshCompetitorCandidates(item = {}, forceRefresh = false) {
  if (item?.lat == null || item?.lng == null) return false;
  if (forceRefresh) return true;
  return !Array.isArray(item?.nearbyCandidates) || item.nearbyCandidates.length === 0;
}

// GET /api/hotels/search?q=关键词&city=城市
router.get('/search', authenticate, async (req, res, next) => {
  try {
    const { q, city, providerId = '' } = req.query;
    if (!q) return res.status(400).json({ error: '请输入搜索关键词' });
    if (!city) return res.status(400).json({ error: '请选择城市' });
    const rawProviderId = String(providerId || '').trim();
    if (!rawProviderId) return res.status(400).json({ error: '请先选择集团' });
    const resolvedProviderId = normalizeProviderId(rawProviderId);
    if (resolvedProviderId !== rawProviderId) {
      return res.status(400).json({ error: '无效集团类型' });
    }
    const { rows: results, meta } = await searchHotels(q, city, { providerId: resolvedProviderId });
    res.json({ results, meta });
  } catch (err) { next(err); }
});

// GET /api/hotels/nearby?lat=xx&lng=xx&radius=3
router.get('/nearby', authenticate, async (req, res, next) => {
  try {
    const { lat, lng, radius = 3, city = '', providerId = '', providerHotelId = '', hotelId = '', cityCode = '' } = req.query;
    if (lat === undefined || lng === undefined) {
      return res.status(400).json({ error: '请提供坐标' });
    }

    const latNum = Number(lat);
    const lngNum = Number(lng);
    const radiusNum = Number(radius);

    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      return res.status(400).json({ error: '坐标格式无效' });
    }

    const safeRadius = Number.isFinite(radiusNum) && radiusNum > 0 ? radiusNum : 3;
    const results = await searchNearby(latNum, lngNum, safeRadius, String(city || ''), {
      providerId: String(providerId || '').trim(),
      providerHotelId: String(providerHotelId || '').trim(),
      hotelId: String(hotelId || '').trim(),
      cityCode: String(cityCode || '').trim(),
    });
    res.json({ results });
  } catch (err) { next(err); }
});

// GET /api/hotels/geo-search?lat=xx&lng=xx&city=城市&radius=5
router.get('/geo-search', authenticate, async (req, res, next) => {
  try {
    const { lat, lng, city = '', cityCode = '', radius = 5, providerId = '', providerIds = '' } = req.query;
    if (lat === undefined || lng === undefined) {
      return res.status(400).json({ error: '请提供坐标' });
    }

    const latNum = Number(lat);
    const lngNum = Number(lng);
    const radiusNum = Number(radius);
    const safeCity = String(city || '').trim();
    const safeCityCode = String(cityCode || '').trim();

    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      return res.status(400).json({ error: '坐标格式无效' });
    }

    if (!safeCity && !safeCityCode) {
      return res.status(400).json({ error: '请提供城市信息（city 或 cityCode）' });
    }

    const results = await searchGeoHotels(latNum, lngNum, safeCity, {
      cityCode: safeCityCode,
      radiusKm: Number.isFinite(radiusNum) && radiusNum > 0 ? radiusNum : 5,
      providerId: String(providerId || '').trim(),
      providerIds: String(providerIds || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    });

    res.json(results);
  } catch (err) { next(err); }
});

// GET /api/hotels/monitor - 获取监控列表
router.get('/monitor', authenticate, async (req, res, next) => {
  try {
    const { status = 'all' } = req.query;
    const query = { userId: req.user._id };
    if (status === 'active') query.isActive = true;
    if (status === 'paused') query.isActive = false;
    const list = await MonitorList.find(query).sort({ updatedAt: -1, addedAt: -1 });
    res.json({ list });
  } catch (err) { next(err); }
});

// GET /api/hotels/monitor/:hotelId/competitors - 获取竞争圈配置与候选
router.get('/monitor/:hotelId/competitors', authenticate, async (req, res, next) => {
  try {
    const item = await MonitorList.findOne({ userId: req.user._id, hotelId: req.params.hotelId });
    if (!item) return res.status(404).json({ error: '我的酒店不存在' });

    const entitlements = await getUserEntitlements(req.user);
    const competitorLimit = Number(entitlements?.competitorLimit) || 3;
    const forceRefresh = parseRefreshFlag(req.query.refresh);
    const normalizedState = normalizeCompetitorResponseState(item, competitorLimit);
    let nearbyCandidates = normalizedState.nearbyCandidates;
    let competitorHotels = normalizedState.competitorHotels;
    let nearbySource = nearbyCandidates.length ? 'cache' : 'empty';
    let shouldPersist = false;

    if (JSON.stringify(item.nearbyCandidates || []) !== JSON.stringify(nearbyCandidates)) {
      item.nearbyCandidates = nearbyCandidates;
      shouldPersist = true;
    }
    if (JSON.stringify(item.competitorHotels || []) !== JSON.stringify(competitorHotels)) {
      item.competitorHotels = competitorHotels;
      item.nearbyHotelIds = normalizedState.nearbyHotelIds;
      shouldPersist = true;
    }

    if (shouldRefreshCompetitorCandidates(item, forceRefresh)) {
      let nearbyRows = [];
      try {
        nearbyRows = await searchNearby(Number(item.lat), Number(item.lng), 3, String(item.city || ''), {
          providerId: String(item.providerId || '').trim(),
          providerHotelId: String(item.providerHotelId || '').trim(),
          hotelId: String(item.hotelId || '').trim(),
          cityCode: String(item.cityCode || '').trim(),
        });
      } catch {
        if (forceRefresh) {
          return res.status(502).json({ error: '候选酒店刷新失败，请稍后重试' });
        }
      }
      nearbyCandidates = normalizeNearbyCandidateRows(nearbyRows, item.hotelId);
      item.nearbyCandidates = nearbyCandidates;
      nearbySource = 'live';
      shouldPersist = true;
    }

    if ((!Array.isArray(item.competitorHotels) || item.competitorHotels.length === 0) && nearbyCandidates.length) {
      const defaultCompetitors = normalizeCompetitorRows(nearbyCandidates, competitorLimit);
      competitorHotels = defaultCompetitors;
      item.competitorHotels = defaultCompetitors;
      item.nearbyHotelIds = defaultCompetitors.map((x) => x.hotelId).filter(Boolean);
      shouldPersist = true;
    } else {
      competitorHotels = normalizeCompetitorRows(item.competitorHotels || [], competitorLimit);
      if (JSON.stringify(item.competitorHotels || []) !== JSON.stringify(competitorHotels)) {
        item.competitorHotels = competitorHotels;
        item.nearbyHotelIds = competitorHotels.map((x) => x.hotelId).filter(Boolean);
        shouldPersist = true;
      }
    }

    if (shouldPersist) {
      await item.save();
    }

    const canAdjustNow = !item.competitorNextAdjustAt || new Date(item.competitorNextAdjustAt).getTime() <= Date.now();
    res.json({
      hotelId: item.hotelId,
      hotelName: item.name,
      competitorHotels: competitorHotels,
      nearbyCandidates: nearbyCandidates,
      competitorUpdatedAt: item.competitorUpdatedAt || null,
      competitorNextAdjustAt: item.competitorNextAdjustAt || null,
      canAdjustNow,
      competitorManageEnabled: entitlements?.competitorManageEnabled === true,
      competitorLimit,
      nearbySource,
    });
  } catch (err) { next(err); }
});

// PUT /api/hotels/monitor/:hotelId/competitors - 设置竞争圈酒店（7天最多调整1次）
router.put('/monitor/:hotelId/competitors', authenticate, async (req, res, next) => {
  try {
    const entitlements = await getUserEntitlements(req.user);
    if (entitlements?.competitorManageEnabled !== true) {
      return res.status(403).json({ error: '当前套餐暂不支持自定义竞争圈酒店' });
    }

    const { competitors = [] } = req.body || {};
    const item = await MonitorList.findOne({ userId: req.user._id, hotelId: req.params.hotelId });
    if (!item) return res.status(404).json({ error: '我的酒店不存在' });

    if (item.competitorNextAdjustAt && new Date(item.competitorNextAdjustAt).getTime() > Date.now()) {
      return res.status(403).json({ error: '竞争圈酒店 7 天内仅可调整 1 次' });
    }

    const normalized = normalizeCompetitorRows(competitors);
    const competitorLimit = Number(entitlements?.competitorLimit) || 3;
    if (normalized.length > competitorLimit) {
      return res.status(400).json({ error: `竞争圈酒店数量超出当前套餐上限（${competitorLimit}）` });
    }
    const expectedProviderId = normalizeProviderId(item.providerId);
    if (normalized.some((row) => normalizeProviderId(row.providerId) !== expectedProviderId)) {
      return res.status(400).json({ error: '当前版本仅支持同集团竞争圈对比' });
    }
    item.competitorHotels = normalized;
    item.nearbyHotelIds = normalized.map((x) => x.hotelId).filter(Boolean);
    item.competitorUpdatedAt = new Date();
    item.competitorNextAdjustAt = dayjs().add(7, 'day').toDate();
    await item.save();

    res.json({
      ok: true,
      competitorHotels: item.competitorHotels,
      competitorUpdatedAt: item.competitorUpdatedAt,
      competitorNextAdjustAt: item.competitorNextAdjustAt,
      competitorManageEnabled: true,
      message: '竞争圈酒店已更新',
    });
  } catch (err) { next(err); }
});

// POST /api/hotels/monitor - 添加监控酒店
router.post('/monitor',
  authenticate,
  opLog('monitor.add', (req) => ({ target: req.body.name || req.body.hotelId, hotelId: req.body.hotelId })),
  async (req, res, next) => {
  try {
    const { hotelId: rawHotelId, providerId = '', providerHotelId = '', name, brand, brandCode, city, cityCode, lat, lng, address, detailUrl, rateUrl } = req.body;
    const ctx = normalizeProviderContext({
      providerId,
      providerHotelId,
      hotelId: rawHotelId,
    });

    if (!ctx.providerHotelId || !name) return res.status(400).json({ error: '缺少酒店信息' });

    const count = await MonitorList.countDocuments({ userId: req.user._id, isActive: true });
    const entitlements = await getUserEntitlements(req.user);
    const hotelLimit = Number(entitlements?.hotelLimit ?? 1);
    if (count >= hotelLimit) {
      return res.status(403).json({ error: `当前套餐最多监控 ${hotelLimit} 家酒店，请升级套餐` });
    }

    let nearbyCandidates = [];
    let defaultCompetitors = [];
    if (lat != null && lng != null) {
      const nearbyRows = await searchNearby(Number(lat), Number(lng), 3, String(city || ''), {
        providerId: ctx.providerId,
        providerHotelId: ctx.providerHotelId,
        hotelId: ctx.hotelId,
        cityCode: String(cityCode || '').trim(),
      }).catch(() => []);
      nearbyCandidates = normalizeNearbyCandidateRows(nearbyRows, ctx.hotelId);
      defaultCompetitors = normalizeCompetitorRows(nearbyCandidates, Number(entitlements?.competitorLimit) || 3);
    }

    const resolvedDetailUrl = String(detailUrl || rateUrl || '').trim() || buildHotelDetailUrl(ctx.hotelId, {
      providerId: ctx.providerId,
      providerHotelId: ctx.providerHotelId,
    });

    const item = await MonitorList.findOneAndUpdate(
      { userId: req.user._id, hotelId: ctx.hotelId },
      {
        hotelId: ctx.hotelId,
        providerId: ctx.providerId,
        providerHotelId: ctx.providerHotelId,
        name,
        brand,
        brandCode: String(brandCode || '').trim(),
        city,
        cityCode: String(cityCode || '').trim(),
        lat,
        lng,
        address: String(address || '').trim(),
        detailUrl: resolvedDetailUrl,
        rateUrl: String(rateUrl || '').trim(),
        metaUpdatedAt: new Date(),
        isActive: true,
        addedAt: new Date(),
        nearbyCandidates,
        competitorHotels: defaultCompetitors,
        nearbyHotelIds: defaultCompetitors.map((x) => x.hotelId).filter(Boolean),
      },
      { upsert: true, new: true }
    );

    triggerScrape(req.user, [item], { manual: true, source: 'monitor_add' })
      .catch((e) => console.error('[monitor.add] immediate scrape failed:', e?.message || e));

    res.json({
      ok: true,
      item,
      nearbyCandidates,
      message: '酒店添加成功，接下来可以设置竞争圈。',
    });
  } catch (err) { next(err); }
});

// DELETE /api/hotels/monitor/:hotelId - 移除监控酒店
router.delete('/monitor/:hotelId',
  authenticate,
  opLog('monitor.remove', (req) => ({ target: req.params.hotelId, hotelId: req.params.hotelId })),
  async (req, res, next) => {
    try {
      const removed = await MonitorList.findOneAndDelete(
        { userId: req.user._id, hotelId: req.params.hotelId }
      );
      if (!removed) return res.status(404).json({ error: '我的酒店不存在' });
      res.json({ ok: true });
    } catch (err) { next(err); }
  }
);

// PATCH /api/hotels/monitor/:hotelId/status - 暂停/恢复监控
router.patch('/monitor/:hotelId/status',
  authenticate,
  opLog('monitor.status', (req) => ({ target: req.params.hotelId, hotelId: req.params.hotelId, isActive: req.body?.isActive })),
  async (req, res, next) => {
    try {
      const { isActive } = req.body || {};
      if (typeof isActive !== 'boolean') {
        return res.status(400).json({ error: 'isActive 必须是布尔值' });
      }
      const item = await MonitorList.findOneAndUpdate(
        { userId: req.user._id, hotelId: req.params.hotelId },
        { isActive },
        { new: true }
      );
      if (!item) return res.status(404).json({ error: '我的酒店不存在' });
      res.json({ ok: true, item, message: isActive ? '已恢复监控' : '已暂停监控' });
    } catch (err) { next(err); }
  }
);

export default router;
