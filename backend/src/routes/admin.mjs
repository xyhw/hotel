// src/routes/admin.mjs - 管理后台专用接口
import { Router } from 'express';
import { authenticate, requireAdmin } from '../middleware/auth.mjs';
import { createAdminAccessRouter } from './admin/access.mjs';
import { createAdminAiRouter } from './admin/ai.mjs';
import { createAdminUsersRouter } from './admin/users.mjs';
import { createAdminMonitorsRouter } from './admin/monitors.mjs';
import { createAdminOperationsRouter } from './admin/operations.mjs';
import createAdminWechatRouter from './admin/wechat.mjs';
import { createAdminRobotGroupsRouter } from './admin/robotGroups.mjs';
import { createAdminChannelsRouter } from './admin/channels.mjs';
import { createAdminCtripRouter } from './admin/ctrip.mjs';
import { sendAibotUserImageMsg, sendAibotUserMsg } from '../aibot/outbound.mjs';
import User from '../models/User.mjs';
import Order from '../models/Order.mjs';
import CreditOrder from '../models/CreditOrder.mjs';
import Alert from '../models/Alert.mjs';
import MonitorList from '../models/MonitorList.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import RangeAdviceLog from '../models/RangeAdviceLog.mjs';
import AiAdvicePageCache from '../models/AiAdvicePageCache.mjs';
import AiAdviceFeedback from '../models/AiAdviceFeedback.mjs';
import { opLog } from '../middleware/logger.mjs';
import dayjs from 'dayjs';
import ScrapeJob from '../models/ScrapeJob.mjs';
import { getCandidateSignalsForScope, getFeedbackSignalWeights, buildThresholdSnapshot } from '../services/aiAdviceFeedback.mjs';
import { getProviderLabel } from '../services/providerCatalog.mjs';

const router = Router();

// 所有 admin 接口要求登录 + 管理员权限
router.use(authenticate, requireAdmin);
router.use(createAdminUsersRouter());
router.use(createAdminMonitorsRouter());
router.use(createAdminOperationsRouter());
router.use(createAdminAccessRouter());
router.use(createAdminAiRouter());
router.use(createAdminWechatRouter);
router.use(createAdminRobotGroupsRouter());
router.use(createAdminChannelsRouter());
// 携程登录运维通道:二维码/提示必须真实经智能机器人私聊送达（先发图、再补引导 markdown）
router.use(createAdminCtripRouter({
  deps: {
    // pushTarget = { botId, wecomUserid, userId, label }（ctrip.mjs 已解析好的私聊身份）
    sendImage: async (pushTarget, buffer) => {
      const r = await sendAibotUserImageMsg(
        { botId: pushTarget.botId, userid: pushTarget.wecomUserid },
        { imageBase64: buffer.toString('base64') },
      );
      return r.ok ? { success: true } : { success: false, error: r.error };
    },
    sendMarkdown: async (pushTarget, { content } = {}) => {
      const r = await sendAibotUserMsg(
        { botId: pushTarget.botId, userid: pushTarget.wecomUserid },
        { content },
      );
      return r.ok ? { success: true } : { success: false, error: r.error };
    },
  },
}));

// GET /api/admin/options - 管理端选项元数据
// GET /api/admin/stats - 统计数据（Dashboard用）
router.get('/stats', async (req, res, next) => {
  try {
    const today = dayjs().startOf('day').toDate();
    const thisMonth = dayjs().startOf('month').toDate();
    const [totalUsers, paidUsers, totalOrders, paidOrders, totalMonitor, todayScrapes, creditRevenue, legacyRevenue] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ plan: { $ne: 'free' }, planExpiry: { $gt: new Date() } }),
      CreditOrder.countDocuments(),
      CreditOrder.countDocuments({ status: 'paid' }),
      MonitorList.countDocuments({ isActive: true }),
      ScrapeRecord.countDocuments({ createdAt: { $gte: today } }),
      CreditOrder.aggregate([
        { $match: { status: 'paid', createdAt: { $gte: thisMonth } } },
        { $group: { _id: null, total: { $sum: '$pointsCost' } } }
      ]),
      Order.aggregate([
        { $match: { status: 'paid', createdAt: { $gte: thisMonth } } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
    ]);
    res.json({
      totalUsers,
      paidUsers,
      totalOrders,
      paidOrders,
      totalMonitor,
      todayScrapes,
      monthRevenue: creditRevenue[0]?.total || 0,
      monthCredits: creditRevenue[0]?.total || 0,
      legacyCashRevenueYuan: Number((((legacyRevenue[0]?.total) || 0) / 100).toFixed(2)),
    });
  } catch (err) { next(err); }
});

// GET /api/admin/dashboard - 后台首页聚合数据
router.get('/dashboard', async (req, res, next) => {
  try {
    const today = dayjs().startOf('day').toDate();
    const thisMonth = dayjs().startOf('month').toDate();

    const [totalUsers, paidUsers, totalOrders, paidOrders, totalMonitor, todayScrapes, latestAlerts, recentOrders, creditRevenue, legacyRevenue, providerMonitorAgg, providerScrapeAgg, scrapeJobHealthAgg, scrapeJobErrorsAgg] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ plan: { $ne: 'free' }, planExpiry: { $gt: new Date() } }),
      CreditOrder.countDocuments(),
      CreditOrder.countDocuments({ status: 'paid' }),
      MonitorList.countDocuments({ isActive: true }),
      ScrapeRecord.countDocuments({ createdAt: { $gte: today } }),
      Alert.find().sort({ sentAt: -1, createdAt: -1 }).limit(10).lean(),
      CreditOrder.find().sort({ createdAt: -1 }).limit(10).lean(),
      CreditOrder.aggregate([
        { $match: { status: 'paid', createdAt: { $gte: thisMonth } } },
        { $group: { _id: null, total: { $sum: '$pointsCost' } } }
      ]),
      Order.aggregate([
        { $match: { status: 'paid', createdAt: { $gte: thisMonth } } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      MonitorList.aggregate([
        {
          $group: {
            _id: { $ifNull: ['$providerId', 'jinjiang'] },
            hotelIds: { $addToSet: '$hotelId' },
            monitorCount: { $sum: 1 },
            activeMonitorCount: { $sum: { $cond: [{ $eq: ['$isActive', true] }, 1, 0] } },
            latestMonitorAt: { $max: '$updatedAt' },
          },
        },
      ]),
      ScrapeRecord.aggregate([
        { $match: { createdAt: { $gte: today } } },
        {
          $group: {
            _id: {
              $cond: [
                { $regexMatch: { input: '$hotelId', regex: /^huazhu:/ } },
                'huazhu',
                'jinjiang',
              ],
            },
            todayScrapes: { $sum: 1 },
            latestScrapedAt: { $max: '$scrapedAt' },
          },
        },
      ]),
      ScrapeJob.aggregate([
        { $match: { createdAt: { $gte: today } } },
        {
          $group: {
            _id: {
              $cond: [
                { $regexMatch: { input: '$hotelId', regex: /^huazhu:/ } },
                'huazhu',
                'jinjiang',
              ],
            },
            total: { $sum: 1 },
            success: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
            orphaned: { $sum: { $cond: [{ $eq: ['$errorCode', 'ORPHANED'] }, 1, 0] } },
            avgDurationMs: { $avg: '$durationMs' },
            lastFinishedAt: { $max: '$finishedAt' },
          },
        },
      ]),
      ScrapeJob.aggregate([
        { $match: { createdAt: { $gte: today }, status: 'failed', errorCode: { $ne: 'ORPHANED' } } },
        {
          $group: {
            _id: {
              $cond: [
                { $regexMatch: { input: '$hotelId', regex: /^huazhu:/ } },
                'huazhu',
                'jinjiang',
              ],
            },
            topErrors: { $push: { code: '$errorCode', layer: '$errorLayer', channel: '$channelUsed' } },
          },
        },
      ]),
    ]);

    const alerts = latestAlerts.map(a => ({
      id: a._id,
      hotelId: a.hotelId,
      hotelName: a.hotelName,
      type: a.type,
      title: a.title,
      message: a.detail || a.title,
      createdAt: a.sentAt || a.createdAt,
      isRead: a.isRead,
      pushStatus: a.pushStatus || 'pending',
      pushSkipped: a.pushSkipped || '',
    }));

    const orders = recentOrders.map(o => ({
      id: o._id,
      orderId: o.orderNo,
      orderNo: o.orderNo,
      userId: o.userId,
      plan: o.productCode,
      months: o.months,
      amount: o.pointsCost,
      pointsCost: o.pointsCost,
      paidUsed: o.paidUsed,
      bonusUsed: o.bonusUsed,
      status: o.status,
      createdAt: o.createdAt,
      paidAt: o.activatedAt,
      expiry: o.activatedUntil,
      manualRefundRequired: o.manualRefundRequired === true,
    }));

    const recentMonitors = await MonitorList.find({ isActive: true })
      .sort({ updatedAt: -1, addedAt: -1 })
      .limit(10)
      .lean();

    const latestScrape = await ScrapeRecord.findOne().sort({ scrapedAt: -1 }).lean();
    const providerScrapeMap = new Map((providerScrapeAgg || []).map((item) => [String(item._id), item]));

    // 采集健康：基于 ScrapeJob 按 provider 聚合成功率/失败/僵尸/平均耗时,并归并 top 失败原因
    const jobHealthMap = new Map((scrapeJobHealthAgg || []).map((h) => [String(h._id), h]));
    const jobErrorsMap = new Map((scrapeJobErrorsAgg || []).map((e) => [String(e._id), e]));
    const ERROR_CODE_LABEL = {
      '11000': 'MongoDB 重复键',
      'ORPHANED': '僵尸任务(已被重启回收)',
      'SCRAPE_CHAIN_FAILED': '全链路失败',
      'SCRAPE_FAILED': '采集失败',
      'RATE_LIMIT': '上游限流',
      'AUTH': '认证失败',
      'API_BLOCKED': '上游封禁',
      'TIMEOUT': '请求超时',
      'EMPTY_ROOM_LIST': '空房型',
      'UPSTREAM_5XX': '上游 5xx',
      'NETWORK': '网络错误',
      'ENOTFOUND': 'DNS 失败',
      'ETIMEDOUT': '连接超时',
    };
    const toTopErrors = (errs = [], limitN = 3) => {
      const counts = new Map();
      for (const e of errs) {
        const code = String(e?.code || e?.layer || 'UNKNOWN');
        const key = code;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return [...counts.entries()]
        .map(([error, count]) => ({ error, label: ERROR_CODE_LABEL[error] || error, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, limitN);
    };

    const providerSummary = (providerMonitorAgg || []).map((item) => {
      const providerId = String(item._id || 'jinjiang');
      const scrapeInfo = providerScrapeMap.get(providerId);
      const health = jobHealthMap.get(providerId) || {};
      const healthErrors = jobErrorsMap.get(providerId) || {};
      const totalJobs = Number(health.total || 0);
      const successJobs = Number(health.success || 0);
      const realAttempts = totalJobs - Number(health.orphaned || 0); // 僵尸不计入真实采集成功率
      const successRate = realAttempts > 0 ? Math.round((successJobs / realAttempts) * 1000) / 10 : null;
      return {
        providerId,
        providerLabel: getProviderLabel(providerId),
        hotelCount: Array.isArray(item.hotelIds) ? item.hotelIds.length : 0,
        monitorCount: Number(item.monitorCount || 0),
        activeMonitorCount: Number(item.activeMonitorCount || 0),
        todayScrapes: Number(scrapeInfo?.todayScrapes || 0),
        latestMonitorAt: item.latestMonitorAt || null,
        latestScrapedAt: scrapeInfo?.latestScrapedAt || null,
        health: {
          jobsToday: totalJobs,
          successCount: successJobs,
          failedCount: Number(health.failed || 0),
          orphanedCount: Number(health.orphaned || 0),
          successRate,
          avgDurationMs: Math.round(Number(health.avgDurationMs || 0)),
          lastFinishedAt: health.lastFinishedAt || null,
          topErrors: toTopErrors(healthErrors.topErrors || []),
        },
      };
    }).sort((a, b) => b.hotelCount - a.hotelCount || a.providerLabel.localeCompare(b.providerLabel, 'zh-CN'));

    const since24h = dayjs().subtract(24, 'hour').toDate();
    const [rangeAdviceStats, aiPageCacheStats, feedbackStats, feedbackSignalStats, feedbackScopeStats, feedbackSourceStats, feedbackPatternStats, future7dSignalWeights, point7dSignalWeights] = await Promise.all([
      RangeAdviceLog.aggregate([
        { $match: { createdAt: { $gte: since24h } } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            cacheHits: { $sum: { $cond: [{ $eq: ['$cacheHit', true] }, 1, 0] } },
            llmUsed: { $sum: { $cond: [{ $eq: ['$usedLlm', true] }, 1, 0] } },
            success: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } },
            fallback: { $sum: { $cond: [{ $eq: ['$status', 'fallback'] }, 1, 0] } },
            error: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
            avgDurationMs: { $avg: '$durationMs' },
          }
        }
      ]),
      AiAdvicePageCache.aggregate([
        { $match: { updatedAt: { $gte: since24h } } },
        { $group: { _id: '$scope', count: { $sum: 1 } } }
      ]),
      AiAdviceFeedback.aggregate([
        { $match: { updatedAt: { $gte: since24h } } },
        { $group: { _id: '$feedback', count: { $sum: 1 } } }
      ]),
      AiAdviceFeedback.aggregate([
        { $match: { updatedAt: { $gte: since24h }, reasonSignals: { $exists: true, $ne: [] } } },
        { $unwind: '$reasonSignals' },
        {
          $group: {
            _id: { signal: '$reasonSignals', feedback: '$feedback' },
            count: { $sum: 1 },
          }
        }
      ]),
      AiAdviceFeedback.aggregate([
        { $match: { updatedAt: { $gte: since24h } } },
        {
          $group: {
            _id: { scope: '$scope', feedback: '$feedback' },
            count: { $sum: 1 },
          }
        }
      ]),
      AiAdviceFeedback.aggregate([
        { $match: { updatedAt: { $gte: since24h } } },
        {
          $group: {
            _id: { source: '$source', feedback: '$feedback' },
            count: { $sum: 1 },
          }
        }
      ]),
      AiAdviceFeedback.aggregate([
        { $match: { updatedAt: { $gte: since24h }, patternKeys: { $exists: true, $ne: [] } } },
        { $unwind: '$patternKeys' },
        {
          $group: {
            _id: { pattern: '$patternKeys', feedback: '$feedback' },
            count: { $sum: 1 },
          }
        }
      ]),
      getFeedbackSignalWeights({ scope: 'future7d', reasonSignals: getCandidateSignalsForScope('future7d'), maxDays: 7 }),
      getFeedbackSignalWeights({ scope: '7d', reasonSignals: getCandidateSignalsForScope('7d'), maxDays: 7 }),
    ]);

    const rangeAgg = rangeAdviceStats[0] || {};
    const cacheMap = Object.fromEntries(aiPageCacheStats.map(x => [String(x._id), Number(x.count || 0)]));
    const feedbackMap = Object.fromEntries(feedbackStats.map(x => [String(x._id), Number(x.count || 0)]));
    const feedbackLike = Number(feedbackMap.like || 0);
    const feedbackDislike = Number(feedbackMap.dislike || 0);
    const feedbackTotal = feedbackLike + feedbackDislike;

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

    const signalRows = toAttributionRows(feedbackSignalStats, 'signal').sort((a, b) => b.total - a.total || a.approvalRate - b.approvalRate);
    const scopeRows = toAttributionRows(feedbackScopeStats, 'scope').sort((a, b) => b.total - a.total);
    const sourceRows = toAttributionRows(feedbackSourceStats, 'source').sort((a, b) => b.total - a.total);
    const patternRows = toAttributionRows(feedbackPatternStats, 'pattern').sort((a, b) => b.total - a.total || a.approvalRate - b.approvalRate);
    const thresholdSnapshots = [
      { scope: 'future7d', rows: buildThresholdSnapshot('future7d', future7dSignalWeights) },
      { scope: '7d', rows: buildThresholdSnapshot('7d', point7dSignalWeights) },
    ];

    res.json({
      stats: {
        totalUsers,
        paidUsers,
        totalOrders,
        paidOrders,
        totalMonitor,
        todayScrapes,
        monthRevenue: creditRevenue[0]?.total || 0,
        monthCredits: creditRevenue[0]?.total || 0,
        legacyCashRevenueYuan: Number((((legacyRevenue[0]?.total) || 0) / 100).toFixed(2)),
      },
      monitorSummary: {
        hotelCount: totalMonitor,
        todayScrapes,
      },
      runSummary: {
        totalRuns: todayScrapes,
        lastRunAt: latestScrape?.scrapedAt || null,
      },
      providerSummary,
      aiAdviceSummary: {
        last24hTotal: Number(rangeAgg.total || 0),
        cacheHits: Number(rangeAgg.cacheHits || 0),
        llmUsed: Number(rangeAgg.llmUsed || 0),
        success: Number(rangeAgg.success || 0),
        fallback: Number(rangeAgg.fallback || 0),
        error: Number(rangeAgg.error || 0),
        avgDurationMs: Math.round(Number(rangeAgg.avgDurationMs || 0)),
        overviewCacheEntries: Number(cacheMap.overview || 0),
        detailCacheEntries: Number(cacheMap.detail || 0),
        feedbackLike,
        feedbackDislike,
        feedbackTotal,
        feedbackApprovalRate: feedbackTotal > 0 ? Math.round((feedbackLike / feedbackTotal) * 100) : 0,
        lowApprovalSignals: signalRows.filter((x) => x.total >= 2).sort((a, b) => a.approvalRate - b.approvalRate || b.total - a.total).slice(0, 5),
        highApprovalSignals: signalRows.filter((x) => x.total >= 2).sort((a, b) => b.approvalRate - a.approvalRate || b.total - a.total).slice(0, 5),
        topPatterns: patternRows.filter((x) => x.total >= 2).slice(0, 6),
        thresholdSnapshots,
        scopeAttribution: scopeRows,
        sourceAttribution: sourceRows,
      },
      recentMonitors: recentMonitors.map(m => ({
        _id: m._id,
        hotelId: m.hotelId,
        hotelName: m.hotelName || '',
        city: m.city || '',
        enabled: m.isActive !== false,
        lastRunAt: m.updatedAt || m.addedAt || null,
      })),
      alerts,
      orders,
    });
  } catch (err) { next(err); }
});

// DELETE /api/admin/alerts/:id - 删除预警
router.delete('/alerts/:id',
  opLog('alert.delete', (req) => ({ target: req.params.id })),
  async (req, res, next) => {
  try {
    await Alert.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  } catch (err) { next(err); }
});


export default router;
