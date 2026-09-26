import { Router } from 'express';
import dayjs from 'dayjs';

import User from '../../models/User.mjs';
import Alert from '../../models/Alert.mjs';
import MonitorList from '../../models/MonitorList.mjs';
import ScrapeJob from '../../models/ScrapeJob.mjs';
import ScrapeRecord from '../../models/ScrapeRecord.mjs';
import { isMainFormRecord } from '../../services/compareService.mjs';
import { opLog } from '../../middleware/logger.mjs';
import { triggerSharedScrape } from '../../services/scrapeService.mjs';

export function createAdminMonitorsRouter() {
  const router = Router();

  router.get('/monitors', async (req, res, next) => {
    try {
      const { q = '', city = '', active = 'all', page = 1, limit = 10 } = req.query;
      const pageNum = Math.max(1, Number(page) || 1);
      const limitNum = Math.min(100, Math.max(1, Number(limit) || 10));
      const baseMatch = {};
      if (active === 'active') baseMatch.isActive = true;
      if (active === 'paused') baseMatch.isActive = false;
      if (city) baseMatch.city = city;
      if (q) {
        baseMatch.$or = [
          { hotelId: { $regex: q, $options: 'i' } },
          { name: { $regex: q, $options: 'i' } },
          { brand: { $regex: q, $options: 'i' } },
          { city: { $regex: q, $options: 'i' } },
        ];
      }

      const grouped = await MonitorList.aggregate([
        { $match: baseMatch },
        { $sort: { updatedAt: -1, addedAt: -1 } },
        {
          $group: {
            _id: '$hotelId',
            hotelId: { $first: '$hotelId' },
            providerId: { $first: '$providerId' },
            providerHotelId: { $first: '$providerHotelId' },
            name: { $first: '$name' },
            brand: { $first: '$brand' },
            city: { $first: '$city' },
            lat: { $first: '$lat' },
            lng: { $first: '$lng' },
            addedAt: { $first: '$addedAt' },
            updatedAt: { $first: '$updatedAt' },
            subscriberCount: { $sum: 1 },
            activeSubscriberCount: { $sum: { $cond: [{ $eq: ['$isActive', true] }, 1, 0] } },
          },
        },
        { $sort: { activeSubscriberCount: -1, updatedAt: -1 } },
      ]);

      const hotelIds = grouped.map((item) => String(item.hotelId)).filter(Boolean);
      const [latestRecords, latestJobs] = await Promise.all([
        hotelIds.length
          ? ScrapeRecord.aggregate([
              {
                // v2 M5：主形态过滤——防竞对补采形态记录（nearby/futurePrices 空数组）
                // 被当作「最新价格/售罄率」展示（双身份酒店同源缺陷，与用户侧 isMainFormRecord 语义一致）
                $match: {
                  hotelId: { $in: hotelIds },
                  $or: [
                    { nearby: { $exists: true, $ne: [] } },
                    { futurePrices: { $exists: true, $ne: [] } },
                    { raw: { $exists: true } },
                  ],
                },
              },
              { $sort: { scrapedAt: -1 } },
              {
                $group: {
                  _id: '$hotelId',
                  scrapedAt: { $first: '$scrapedAt' },
                  minPrice: { $first: '$minPrice' },
                  avgPrice: { $first: '$avgPrice' },
                  maxPrice: { $first: '$maxPrice' },
                  soldOutRate: { $first: '$soldOutRate' },
                  rooms: { $first: '$rooms' },
                  date: { $first: '$date' },
                },
              },
            ])
          : [],
        hotelIds.length
          ? ScrapeJob.aggregate([
              { $match: { hotelId: { $in: hotelIds } } },
              { $sort: { queuedAt: -1 } },
              {
                $group: {
                  _id: '$hotelId',
                  latestStatus: { $first: '$status' },
                  latestQueuedAt: { $first: '$queuedAt' },
                  latestErrorCode: { $first: '$errorCode' },
                  latestErrorLayer: { $first: '$errorLayer' },
                  latestChannelUsed: { $first: '$channelUsed' },
                },
              },
            ])
          : [],
      ]);

      const latestMap = new Map(latestRecords.map((item) => [String(item._id), item]));
      const latestJobMap = new Map(latestJobs.map((item) => [String(item._id), item]));

      const rows = grouped.map((item) => {
        const latest = latestMap.get(String(item.hotelId));
        const latestJob = latestJobMap.get(String(item.hotelId));
        const rooms = latest?.rooms || [];
        const stocks = rooms.map((room) => Number(room.stock)).filter((value) => Number.isFinite(value));
        const stockSummary = stocks.length ? Math.max(...stocks) : null;
        return {
          hotelId: item.hotelId,
          providerId: item.providerId || 'jinjiang',
          providerHotelId: item.providerHotelId || '',
          name: item.name,
          brand: item.brand,
          city: item.city,
          lat: item.lat,
          lng: item.lng,
          addedAt: item.addedAt,
          updatedAt: item.updatedAt,
          monitorCount: item.subscriberCount || 0,
          activeMonitorCount: item.activeSubscriberCount || 0,
          lastUpdate: latest?.scrapedAt || null,
          lastDate: latest?.date || null,
          lastPrice: latest?.minPrice ?? null,
          avgPrice: latest?.avgPrice ?? null,
          maxPrice: latest?.maxPrice ?? null,
          soldOutRate: latest?.soldOutRate ?? null,
          lastStock: stockSummary,
          latestJobStatus: latestJob?.latestStatus || '',
          latestErrorCode: latestJob?.latestErrorCode || '',
          latestErrorLayer: latestJob?.latestErrorLayer || '',
          latestChannelUsed: latestJob?.latestChannelUsed || '',
        };
      });

      const total = rows.length;
      const paged = rows.slice((pageNum - 1) * limitNum, (pageNum - 1) * limitNum + limitNum);
      res.json({ list: paged, total, page: pageNum, limit: limitNum });
    } catch (err) {
      next(err);
    }
  });

  router.get('/monitors/:hotelId/detail', async (req, res, next) => {
    try {
      const hotelId = String(req.params.hotelId || '');
      const [monitors, jobs, alerts, records] = await Promise.all([
        MonitorList.find({ hotelId }).sort({ isActive: -1, updatedAt: -1 }).lean(),
        ScrapeJob.find({ hotelId }).sort({ queuedAt: -1 }).limit(20).lean(),
        Alert.find({ hotelId }).sort({ sentAt: -1, createdAt: -1 }).limit(20).lean(),
        ScrapeRecord.find({ hotelId }).sort({ scrapedAt: -1 }).limit(20).lean(),
      ]);
      if (!monitors.length && !jobs.length && !alerts.length && !records.length) {
        return res.status(404).json({ error: '酒店不存在' });
      }

      const userIds = [...new Set(monitors.map((item) => String(item.userId)).filter(Boolean))];
      const users = userIds.length
        ? await User.find({ _id: { $in: userIds } }, { nickname: 1, username: 1, openid: 1, plan: 1, role: 1, isActive: 1 }).lean()
        : [];
      const userMap = new Map(users.map((item) => [String(item._id), item]));

      const failedJobs7d = jobs.filter((item) => item.status === 'failed' && dayjs(item.queuedAt).isAfter(dayjs().subtract(7, 'day'))).length;
      const totalJobs7d = jobs.filter((item) => dayjs(item.queuedAt).isAfter(dayjs().subtract(7, 'day'))).length;
      // v2 M5：latestRecord 选取主形态优先（竞对补采形态 scrapedAt 更新会抢先）；records 列表仍全量返回
      const latestRecord = records.find((r) => isMainFormRecord(r)) || records[0] || null;
      const subscribers = monitors.map((item) => {
        const user = userMap.get(String(item.userId));
        return {
          id: item._id,
          userId: item.userId,
          nickname: user?.nickname || '',
          username: user?.username || '',
          openid: user?.openid || '',
          plan: user?.plan || 'free',
          role: user?.role || 'user',
          userActive: user?.isActive !== false,
          isActive: item.isActive !== false,
          competitorCount: Array.isArray(item.competitorHotels) ? item.competitorHotels.length : 0,
          addedAt: item.addedAt,
          updatedAt: item.updatedAt,
        };
      });

      const base = monitors[0] || records[0] || jobs[0] || alerts[0] || {};
      res.json({
        hotel: {
          hotelId,
          providerId: base.providerId || 'jinjiang',
          providerHotelId: base.providerHotelId || '',
          name: base.name || base.hotelName || '',
          brand: base.brand || '',
          city: base.city || '',
          lat: base.lat ?? null,
          lng: base.lng ?? null,
          monitorCount: monitors.length,
          activeMonitorCount: monitors.filter((item) => item.isActive !== false).length,
          alertCount7d: alerts.filter((item) => dayjs(item.sentAt || item.createdAt).isAfter(dayjs().subtract(7, 'day'))).length,
          scrapeCount7d: totalJobs7d,
          failedCount7d: failedJobs7d,
          failRate7d: totalJobs7d > 0 ? Math.round((failedJobs7d / totalJobs7d) * 100) : 0,
          latestPrice: latestRecord?.minPrice ?? null,
          latestAvgPrice: latestRecord?.avgPrice ?? null,
          latestMaxPrice: latestRecord?.maxPrice ?? null,
          latestSoldOutRate: latestRecord?.soldOutRate ?? null,
          latestScrapedAt: latestRecord?.scrapedAt || null,
        },
        subscribers,
        jobs: jobs.map((item) => ({
          id: item._id,
          userId: item.userId,
          hotelId: item.hotelId,
          hotelName: item.hotelName,
          source: item.source,
          status: item.status,
          queuedAt: item.queuedAt,
          durationMs: item.durationMs,
          errorCode: item.errorCode,
          errorLayer: item.errorLayer || '',
          channelUsed: item.channelUsed || '',
        })),
        alerts: alerts.map((item) => ({
          id: item._id,
          userId: item.userId,
          hotelId: item.hotelId,
          hotelName: item.hotelName,
          type: item.type,
          title: item.title,
          status: item.status,
          severity: item.severity,
          isRead: item.isRead,
          sentAt: item.sentAt || item.createdAt,
        })),
        records: records.map((item) => ({
          id: item._id,
          date: item.date,
          scrapedAt: item.scrapedAt,
          minPrice: item.minPrice,
          avgPrice: item.avgPrice,
          maxPrice: item.maxPrice,
          soldOutRate: item.soldOutRate,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/monitors/:hotelId/subscribers', async (req, res, next) => {
    try {
      const hotelId = String(req.params.hotelId || '');
      const monitors = await MonitorList.find({ hotelId }).sort({ isActive: -1, updatedAt: -1 }).lean();
      const userIds = monitors.map((item) => item.userId).filter(Boolean);
      const users = await User.find({ _id: { $in: userIds } }, { nickname: 1, username: 1, openid: 1, plan: 1, role: 1, isActive: 1 }).lean();
      const userMap = new Map(users.map((item) => [String(item._id), item]));
      res.json({
        hotelId,
        subscribers: monitors.map((item) => {
          const user = userMap.get(String(item.userId));
          return {
            id: item._id,
            userId: item.userId,
            nickname: user?.nickname || '',
            username: user?.username || '',
            openid: user?.openid || '',
            plan: user?.plan || 'free',
            role: user?.role || 'user',
            userActive: user?.isActive !== false,
            isActive: item.isActive !== false,
            competitorCount: Array.isArray(item.competitorHotels) ? item.competitorHotels.length : 0,
            addedAt: item.addedAt,
            updatedAt: item.updatedAt,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/monitors/:hotelId/refresh', async (req, res, next) => {
    try {
      const hotelId = String(req.params.hotelId || '');
      const monitors = await MonitorList.find({ hotelId, isActive: true }).lean();
      if (!monitors.length) return res.status(404).json({ error: '未找到有效订阅用户' });
      const userIds = [...new Set(monitors.map((item) => String(item.userId)).filter(Boolean))];
      const users = await User.find({ _id: { $in: userIds }, isActive: true }).lean();
      const userMap = new Map(users.map((item) => [String(item._id), item]));
      const subscribers = monitors
        .map((item) => ({ user: userMap.get(String(item.userId)), hotel: item }))
        .filter((item) => item.user);
      if (!subscribers.length) return res.status(404).json({ error: '未找到可执行的活跃用户订阅' });

      const result = await triggerSharedScrape(subscribers, subscribers[0].hotel, { manual: true, source: 'manual' });
      res.json({ ok: true, hotelId, subscriberCount: subscribers.length, result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
