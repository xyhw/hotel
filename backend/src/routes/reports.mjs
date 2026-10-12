// src/routes/reports.mjs - 日报/周报/月报
import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';
import { getUserEntitlements } from '../services/entitlements.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import MonitorList from '../models/MonitorList.mjs';
import dayjs from 'dayjs';

const router = Router();

// B2：周报/月报按 reportsAdvancedEnabled 门控（替换旧 requirePlan；过期付费档经 getUserEntitlements 按 free 结算）
function requireReportsAdvanced() {
  return async (req, res, next) => {
    try {
      const ent = await getUserEntitlements(req.user);
      if (ent?.reportsAdvancedEnabled !== true) {
        return res.status(403).json({ code: 'reports_not_enabled', error: '周报/月报为专业版功能，升级专业版可解锁历史复盘' });
      }
      next();
    } catch (err) { next(err); }
  };
}

// GET /api/reports/daily/:hotelId?date=YYYY-MM-DD
router.get('/daily/:hotelId', authenticate, async (req, res, next) => {
  try {
    const { hotelId } = req.params;
    const date = req.query.date || dayjs().format('YYYY-MM-DD');
    const record = await ScrapeRecord.findOne(
      { userId: req.user._id, hotelId, date },
      { raw: 0 }
    );
    if (!record) return res.status(404).json({ error: '暂无当日数据，请先采集' });
    res.json({ report: record });
  } catch (err) { next(err); }
});

// GET /api/reports/weekly/:hotelId - 最近7天汇总
router.get('/weekly/:hotelId', authenticate, requireReportsAdvanced(), async (req, res, next) => {
  try {
    const { hotelId } = req.params;
    const since = dayjs().subtract(6, 'day').format('YYYY-MM-DD');
    const records = await ScrapeRecord.find(
      { userId: req.user._id, hotelId, date: { $gte: since } },
      { raw: 0 },
      { sort: { date: 1 } }
    );
    if (!records.length) return res.status(404).json({ error: '暂无历史数据' });
    res.json({ report: buildWeeklyReport(records) });
  } catch (err) { next(err); }
});

// GET /api/reports/monthly/:hotelId - 本月汇总
router.get('/monthly/:hotelId', authenticate, requireReportsAdvanced(), async (req, res, next) => {
  try {
    const { hotelId } = req.params;
    const since = dayjs().startOf('month').format('YYYY-MM-DD');
    const records = await ScrapeRecord.find(
      { userId: req.user._id, hotelId, date: { $gte: since } },
      { raw: 0 },
      { sort: { date: 1 } }
    );
    if (!records.length) return res.status(404).json({ error: '暂无本月数据' });
    res.json({ report: buildWeeklyReport(records, 'monthly') });
  } catch (err) { next(err); }
});

// GET /api/reports/list - 有数据的日期列表
router.get('/list', authenticate, async (req, res, next) => {
  try {
    const { hotelId } = req.query;
    const query = { userId: req.user._id };
    if (hotelId) query.hotelId = hotelId;
    const dates = await ScrapeRecord.distinct('date', query);
    res.json({ dates: dates.sort().reverse() });
  } catch (err) { next(err); }
});

// --- 内部汇总函数 ---
function buildWeeklyReport(records, type = 'weekly') {
  const label = type === 'monthly' ? '月复盘' : '周复盘';
  const prices   = records.map(r => r.minPrice).filter(p => p > 0);
  const avgPrices = records.map(r => r.avgPrice).filter(p => p > 0);
  const soldOuts = records.map(r => r.soldOutRate);

  const peakDay  = records.reduce((a, b) => a.minPrice > b.minPrice ? a : b, records[0]);
  const troughDay = records.reduce((a, b) => a.minPrice < b.minPrice ? a : b, records[0]);

  return {
    type: label,
    dateRange: { start: records[0].date, end: records[records.length - 1].date },
    days: records.length,
    price: {
      min:    Math.min(...prices),
      max:    Math.max(...prices),
      avg:    Math.round(avgPrices.reduce((a, b) => a + b, 0) / (avgPrices.length || 1)),
      trend:  prices,
    },
    soldOut: {
      avgRate: Math.round(soldOuts.reduce((a, b) => a + b, 0) / (soldOuts.length || 1)),
      daily:   records.map(r => ({ date: r.date, rate: r.soldOutRate })),
    },
    peaks:  { date: peakDay.date,   price: peakDay.minPrice },
    trough: { date: troughDay.date, price: troughDay.minPrice },
    priceDelta: peakDay.minPrice - troughDay.minPrice,
    dailyRecords: records.map(r => ({
      date: r.date, minPrice: r.minPrice, avgPrice: r.avgPrice,
      maxPrice: r.maxPrice, soldOutRate: r.soldOutRate,
    })),
  };
}

export default router;
