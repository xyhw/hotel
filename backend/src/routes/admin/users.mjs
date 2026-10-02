import { Router } from 'express';
import dayjs from 'dayjs';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

import User from '../../models/User.mjs';
import MonitorList from '../../models/MonitorList.mjs';
import ScrapeJob from '../../models/ScrapeJob.mjs';
import ScrapeRecord from '../../models/ScrapeRecord.mjs';
import Alert from '../../models/Alert.mjs';
import AlertRule from '../../models/AlertRule.mjs';
import Order from '../../models/Order.mjs';
import CreditAccount from '../../models/CreditAccount.mjs';
import CreditLedger from '../../models/CreditLedger.mjs';
import CreditOrder from '../../models/CreditOrder.mjs';
import CreditRechargeRequest from '../../models/CreditRechargeRequest.mjs';
import OperationLog from '../../models/OperationLog.mjs';
import AiAdviceFeedback from '../../models/AiAdviceFeedback.mjs';
import AiAdvicePageCache from '../../models/AiAdvicePageCache.mjs';
import { opLog } from '../../middleware/logger.mjs';
import { requirePermission } from '../../middleware/auth.mjs';
import { getUserEntitlements } from '../../services/entitlements.mjs';
import { triggerScrape } from '../../services/scrapeService.mjs';
import { buildPasswordResetUrl, sendPasswordResetMail } from '../../services/authMail.mjs';
import {
  buildCreditAccountSummary,
  formatCreditLedger,
  formatCreditOrder,
  grantCredits,
} from '../../services/creditService.mjs';

const ROLE_OPTIONS = ['super_admin', 'admin', 'user'];

export function createAdminUsersRouter() {
  const router = Router();
  router.use(requirePermission('admin.users.manage'));

  router.get('/users', async (req, res, next) => {
    try {
      const { page = 1, limit = 20, plan, q, role, active } = req.query;
      const pageNum = Math.max(1, Number(page) || 1);
      const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));

      const query = {};
      if (plan) query.plan = plan;
      if (role) query.role = role;
      if (active === 'true') query.isActive = true;
      if (active === 'false') query.isActive = false;
      if (q) {
        query.$or = [
          { nickname: { $regex: q, $options: 'i' } },
          { username: { $regex: q, $options: 'i' } },
          { openid: { $regex: q, $options: 'i' } },
          { email: { $regex: q, $options: 'i' } },
        ];
      }

      const total = await User.countDocuments(query);
      const users = await User.find(query)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean();

      const userIds = users.map((user) => user._id);
      const [monitorCounts, recentJobs, recentAlerts, recentOrders, creditAccounts, creditOrders] = await Promise.all([
        MonitorList.aggregate([
          { $match: { userId: { $in: userIds }, isActive: true } },
          { $group: { _id: '$userId', count: { $sum: 1 } } },
        ]),
        ScrapeJob.aggregate([
          { $match: { userId: { $in: userIds }, queuedAt: { $gte: dayjs().subtract(7, 'day').toDate() } } },
          {
            $group: {
              _id: '$userId',
              latestQueuedAt: { $max: '$queuedAt' },
              failedCount7d: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
            },
          },
        ]),
        Alert.aggregate([
          { $match: { userId: { $in: userIds }, sentAt: { $gte: dayjs().subtract(7, 'day').toDate() } } },
          {
            $group: {
              _id: '$userId',
              alertCount7d: { $sum: 1 },
              unreadCount: { $sum: { $cond: [{ $eq: ['$isRead', false] }, 1, 0] } },
            },
          },
        ]),
        Order.aggregate([
          { $match: { userId: { $in: userIds } } },
          {
            $group: {
              _id: '$userId',
              orderCount: { $sum: 1 },
              latestOrderAt: { $max: '$createdAt' },
            },
          },
        ]),
        CreditAccount.find({ userId: { $in: userIds } }).lean(),
        CreditOrder.aggregate([
          { $match: { userId: { $in: userIds } } },
          {
            $group: {
              _id: '$userId',
              creditOrderCount: { $sum: 1 },
              latestCreditOrderAt: { $max: '$createdAt' },
            },
          },
        ]),
      ]);

      const countMap = Object.fromEntries(monitorCounts.map((item) => [item._id.toString(), item.count]));
      const jobMap = Object.fromEntries(recentJobs.map((item) => [item._id.toString(), item]));
      const alertMap = Object.fromEntries(recentAlerts.map((item) => [item._id.toString(), item]));
      const orderMap = Object.fromEntries(recentOrders.map((item) => [item._id.toString(), item]));
      const creditAccountMap = Object.fromEntries(creditAccounts.map((item) => [item.userId.toString(), item]));
      const creditOrderMap = Object.fromEntries(creditOrders.map((item) => [item._id.toString(), item]));
      const roleLabelMap = {
        super_admin: '超级管理员组',
        admin: '管理员组',
        user: '用户组',
      };

      const entitlementsMap = new Map(
        await Promise.all(users.map(async (user) => [String(user._id), await getUserEntitlements(user)]))
      );

      const result = users.map((user) => ({
        id: user._id,
        username: user.username || '',
        email: user.email || '',
        emailVerified: user.emailVerified === true,
        openid: user.openid,
        wechatBound: Boolean(user.wechatOpenId || user.openid),
        authProviders: Array.isArray(user.authProviders) ? user.authProviders : [],
        nickname: user.nickname,
        role: user.role,
        plan: user.plan,
        planExpiry: user.planExpiry,
        planActive: user.plan === 'free' || (user.planExpiry && user.planExpiry > new Date()),
        creditSummary: buildCreditAccountSummary(creditAccountMap[user._id.toString()] || {}),
        creditOrderCount: Number(creditOrderMap[user._id.toString()]?.creditOrderCount || 0),
        latestCreditOrderAt: creditOrderMap[user._id.toString()]?.latestCreditOrderAt || null,
        hotelLimit: entitlementsMap.get(String(user._id))?.hotelLimit ?? 1,
        monitorCount: countMap[user._id.toString()] || 0,
        latestScrapeAt: jobMap[user._id.toString()]?.latestQueuedAt || null,
        failedCount7d: Number(jobMap[user._id.toString()]?.failedCount7d || 0),
        alertCount7d: Number(alertMap[user._id.toString()]?.alertCount7d || 0),
        unreadAlertCount: Number(alertMap[user._id.toString()]?.unreadCount || 0),
        orderCount: Number(orderMap[user._id.toString()]?.orderCount || 0),
        latestOrderAt: orderMap[user._id.toString()]?.latestOrderAt || null,
        groups: [{ id: String(user.role || 'user'), name: roleLabelMap[String(user.role || 'user')] || '用户组' }],
        createdAt: user.createdAt,
        isActive: user.isActive !== false,
      }));

      res.json({ users: result, total, page: pageNum, limit: limitNum });
    } catch (err) {
      next(err);
    }
  });

  router.get('/users/:id/detail', async (req, res, next) => {
    try {
      const user = await User.findById(req.params.id).lean();
      if (!user) return res.status(404).json({ error: '用户不存在' });

      const [entitlements, creditAccount, monitors, jobs, alerts, orders, creditLedgers, creditOrders] = await Promise.all([
        getUserEntitlements(user),
        CreditAccount.findOne({ userId: user._id }).lean(),
        MonitorList.find({ userId: user._id }).sort({ updatedAt: -1, addedAt: -1 }).limit(20).lean(),
        ScrapeJob.find({ userId: user._id }).sort({ queuedAt: -1 }).limit(20).lean(),
        Alert.find({ userId: user._id }).sort({ sentAt: -1, createdAt: -1 }).limit(20).lean(),
        Order.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20).lean(),
        CreditLedger.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20).lean(),
        CreditOrder.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20).lean(),
      ]);

      const hotelIds = [...new Set(monitors.map((item) => String(item.hotelId || '')).filter(Boolean))];
      const latestRecords = hotelIds.length
        ? await (await import('../../models/ScrapeRecord.mjs')).default.aggregate([
            { $match: { userId: user._id, hotelId: { $in: hotelIds } } },
            { $sort: { scrapedAt: -1 } },
            {
              $group: {
                _id: '$hotelId',
                scrapedAt: { $first: '$scrapedAt' },
                minPrice: { $first: '$minPrice' },
                soldOutRate: { $first: '$soldOutRate' },
              },
            },
          ])
        : [];
      const latestMap = new Map(latestRecords.map((item) => [String(item._id), item]));

      res.json({
        user: {
          id: user._id,
          username: user.username || '',
          email: user.email || '',
          emailVerified: user.emailVerified === true,
          openid: user.openid || '',
          wechatOpenId: user.wechatOpenId || '',
          wechatUnionId: user.wechatUnionId || '',
          wechatBound: Boolean(user.wechatOpenId || user.openid),
          authProviders: Array.isArray(user.authProviders) ? user.authProviders : [],
          nickname: user.nickname || '',
          role: user.role || 'user',
          plan: user.plan || 'free',
          planExpiry: user.planExpiry || null,
          isActive: user.isActive !== false,
          createdAt: user.createdAt,
          entitlements,
          creditSummary: buildCreditAccountSummary(creditAccount || {}),
        },
        monitors: monitors.map((item) => ({
          id: item._id,
          hotelId: item.hotelId,
          name: item.name,
          brand: item.brand,
          city: item.city,
          isActive: item.isActive !== false,
          addedAt: item.addedAt,
          updatedAt: item.updatedAt,
          competitorCount: Array.isArray(item.competitorHotels) ? item.competitorHotels.length : 0,
          lastScrapedAt: latestMap.get(String(item.hotelId))?.scrapedAt || null,
          lastPrice: latestMap.get(String(item.hotelId))?.minPrice ?? null,
          soldOutRate: latestMap.get(String(item.hotelId))?.soldOutRate ?? null,
        })),
        jobs: jobs.map((item) => ({
          id: item._id,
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
          hotelId: item.hotelId,
          hotelName: item.hotelName,
          type: item.type,
          title: item.title,
          status: item.status,
          severity: item.severity,
          isRead: item.isRead,
          sentAt: item.sentAt || item.createdAt,
        })),
        orders: orders.map((item) => ({
          id: item._id,
          orderId: item.orderId,
          plan: item.plan,
          months: item.months,
          amount: item.amount,
          status: item.status,
          createdAt: item.createdAt,
          paidAt: item.paidAt,
          expiry: item.expiry,
        })),
        creditAccount: buildCreditAccountSummary(creditAccount || {}),
        creditLedgers: creditLedgers.map((item) => formatCreditLedger(item)),
        creditOrders: creditOrders.map((item) => formatCreditOrder(item)),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/users/:id/plan',
    opLog('admin.user.plan', (req) => ({ target: req.params.id, plan: req.body.plan, months: req.body.months })),
    async (req, res, next) => {
      try {
        const { plan, months } = req.body;
        const monthsNum = Number(months);

        if (!['free', 'pro', 'enterprise', 'api'].includes(plan)) {
          return res.status(400).json({ error: '无效套餐' });
        }

        if (plan !== 'free' && months !== undefined && (!Number.isFinite(monthsNum) || monthsNum <= 0)) {
          return res.status(400).json({ error: 'months 必须为正整数' });
        }

        const update = { plan };
        if (plan !== 'free' && Number.isFinite(monthsNum) && monthsNum > 0) {
          update.planExpiry = dayjs().add(Math.floor(monthsNum), 'month').toDate();
        } else if (plan === 'free') {
          update.planExpiry = null;
        }
        await User.findByIdAndUpdate(req.params.id, update);
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/users/:id/role',
    opLog('admin.user.role', (req) => ({ target: req.params.id, role: req.body.role })),
    async (req, res, next) => {
      try {
        const { role } = req.body;
        if (!ROLE_OPTIONS.includes(role)) {
          return res.status(400).json({ error: '无效角色' });
        }
        await User.findByIdAndUpdate(req.params.id, { role });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/users/:id/active',
    opLog('admin.user.active', (req) => ({ target: req.params.id, isActive: req.body.isActive })),
    async (req, res, next) => {
      try {
        const { isActive } = req.body;
        await User.findByIdAndUpdate(req.params.id, { isActive: !!isActive });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/users/:id/credits/grant',
    opLog('admin.user.credit_grant', (req) => ({
      target: req.params.id,
      points: req.body?.points,
      bucket: req.body?.bucket,
    })),
    async (req, res, next) => {
      try {
        const user = await User.findById(req.params.id).lean();
        if (!user) return res.status(404).json({ error: '用户不存在' });

        const points = Number(req.body?.points);
        const bucket = String(req.body?.bucket || 'paid');
        const note = String(req.body?.note || '').trim();
        if (!Number.isFinite(points) || points <= 0) {
          return res.status(400).json({ error: '积分数量必须为正整数' });
        }
        if (!['paid', 'bonus'].includes(bucket)) {
          return res.status(400).json({ error: 'bucket 仅支持 paid / bonus' });
        }

        const grantResult = await grantCredits({
          userId: user._id,
          points,
          bucket,
          note,
          operatorId: req.user?._id || null,
          operatorRole: String(req.user?.role || 'admin'),
          reasonType: bucket === 'bonus' ? 'admin_bonus' : 'admin_recharge',
          meta: { source: 'admin_user_detail' },
        });

        const [creditLedgers, creditOrders] = await Promise.all([
          CreditLedger.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20).lean(),
          CreditOrder.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20).lean(),
        ]);

        res.json({
          ok: true,
          account: grantResult.account,
          ledger: grantResult.ledger,
          creditLedgers: creditLedgers.map((item) => formatCreditLedger(item)),
          creditOrders: creditOrders.map((item) => formatCreditOrder(item)),
          message: bucket === 'bonus' ? '赠送积分已到账' : '充值积分已到账',
        });
      } catch (err) {
        if (err?.message === 'invalid_points') {
          return res.status(400).json({ error: '积分数量无效' });
        }
        next(err);
      }
    }
  );

  router.post(
    '/users/:id/send-reset-password',
    opLog('admin.user.send_reset_password', (req) => ({ target: req.params.id })),
    async (req, res, next) => {
      try {
        const user = await User.findById(req.params.id).lean();
        if (!user) return res.status(404).json({ error: '用户不存在' });
        if (!user.email) return res.status(400).json({ error: '该用户未绑定邮箱' });

        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const expireAt = new Date(Date.now() + 30 * 60 * 1000);
        await User.findByIdAndUpdate(user._id, {
          passwordResetTokenHash: tokenHash,
          passwordResetExpireAt: expireAt,
        });

        const resetUrl = await buildPasswordResetUrl({ token: rawToken, email: user.email });
        const delivery = await sendPasswordResetMail({ email: user.email, nickname: user.nickname || user.username, resetUrl });
        res.json({
          ok: true,
          message: '重置密码邮件已发送',
          devResetUrl: process.env.NODE_ENV === 'production' ? undefined : delivery?.resetUrl || resetUrl,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/users/:id/change-password',
    opLog('admin.user.change_password', (req) => ({ target: req.params.id })),
    async (req, res, next) => {
      try {
        const { newPassword } = req.body || {};
        if (!newPassword || typeof newPassword !== 'string') {
          return res.status(400).json({ error: '新密码不能为空' });
        }
        if (newPassword.length < 6) {
          return res.status(400).json({ error: '密码长度不能少于6位' });
        }

        const user = await User.findById(req.params.id).lean();
        if (!user) return res.status(404).json({ error: '用户不存在' });

        const passwordHash = await bcrypt.hash(newPassword, 10);

        await User.findByIdAndUpdate(user._id, {
          passwordHash,
          passwordResetTokenHash: null,
          passwordResetExpireAt: null,
        });

        res.json({ ok: true, message: '密码修改成功' });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/users/:id/monitors/:hotelId/status',
    opLog('admin.user.monitor.status', (req) => ({ userId: req.params.id, hotelId: req.params.hotelId, isActive: req.body?.isActive })),
    async (req, res, next) => {
      try {
        const { isActive } = req.body || {};
        if (typeof isActive !== 'boolean') return res.status(400).json({ error: 'isActive 必须是布尔值' });
        const item = await MonitorList.findOneAndUpdate(
          { userId: req.params.id, hotelId: req.params.hotelId },
          { isActive },
          { new: true }
        ).lean();
        if (!item) return res.status(404).json({ error: '我的酒店不存在' });
        res.json({ ok: true, item, message: isActive ? '已恢复监控' : '已暂停监控' });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/users/:id/monitors/:hotelId',
    opLog('admin.user.monitor.remove', (req) => ({ userId: req.params.id, hotelId: req.params.hotelId })),
    async (req, res, next) => {
      try {
        const item = await MonitorList.findOneAndUpdate(
          { userId: req.params.id, hotelId: req.params.hotelId },
          { isActive: false },
          { new: true }
        ).lean();
        if (!item) return res.status(404).json({ error: '我的酒店不存在' });
        res.json({ ok: true, item, message: '已移除监控' });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/users/:id/monitors/:hotelId/refresh',
    opLog('admin.user.monitor.refresh', (req) => ({ userId: req.params.id, hotelId: req.params.hotelId })),
    async (req, res, next) => {
      try {
        const [user, monitor] = await Promise.all([
          User.findById(req.params.id).lean(),
          MonitorList.findOne({ userId: req.params.id, hotelId: req.params.hotelId, isActive: true }).lean(),
        ]);
        if (!user) return res.status(404).json({ error: '用户不存在' });
        if (!monitor) return res.status(404).json({ error: '未找到有效监控项' });
        if (user.isActive === false) return res.status(400).json({ error: '用户已停用，不能触发采集' });

        await triggerScrape(user, [monitor], { manual: true, source: 'manual' });
        res.json({ ok: true, message: '已触发采集', hotelId: monitor.hotelId });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/users/:id',
    opLog('admin.user.delete', (req) => ({ target: req.params.id })),
    async (req, res, next) => {
      try {
        if (String(req.params.id) === String(req.user._id)) {
          return res.status(400).json({ error: '不能删除当前登录管理员账号' });
        }

        const user = await User.findById(req.params.id).lean();
        if (!user) return res.status(404).json({ error: '用户不存在' });
        if (['admin', 'super_admin'].includes(String(user.role || ''))) {
          return res.status(403).json({ error: '禁止删除管理员账号，请先降级角色' });
        }

        const userId = user._id;
        const openid = String(user.openid || user.wechatOpenId || '').trim();

        const [
          monitorsResult,
          jobsResult,
          recordsResult,
          alertsResult,
          alertRulesResult,
          ordersResult,
          creditAccountResult,
          creditLedgerResult,
          creditOrderResult,
          creditRechargeResult,
          aiFeedbackResult,
          aiCacheResult,
          opLogResult,
          userResult,
        ] = await Promise.all([
          MonitorList.deleteMany({ userId }),
          ScrapeJob.deleteMany({ userId }),
          ScrapeRecord.deleteMany({ userId }),
          Alert.deleteMany({ userId }),
          AlertRule.deleteMany({ userId }),
          Order.deleteMany({ userId }),
          CreditAccount.deleteMany({ userId }),
          CreditLedger.deleteMany({ userId }),
          CreditOrder.deleteMany({ userId }),
          CreditRechargeRequest.deleteMany({ userId }),
          AiAdviceFeedback.deleteMany({ userId }),
          AiAdvicePageCache.deleteMany({ userId }),
          openid ? OperationLog.deleteMany({ $or: [{ userId }, { openid }] }) : OperationLog.deleteMany({ userId }),
          User.deleteOne({ _id: userId }),
        ]);

        res.json({
          ok: true,
          message: '用户及关联数据已删除',
          cleanup: {
            monitors: monitorsResult.deletedCount || 0,
            scrapeJobs: jobsResult.deletedCount || 0,
            scrapeRecords: recordsResult.deletedCount || 0,
            alerts: alertsResult.deletedCount || 0,
            alertRules: alertRulesResult.deletedCount || 0,
            orders: ordersResult.deletedCount || 0,
            creditAccounts: creditAccountResult.deletedCount || 0,
            creditLedgers: creditLedgerResult.deletedCount || 0,
            creditOrders: creditOrderResult.deletedCount || 0,
            creditRechargeRequests: creditRechargeResult.deletedCount || 0,
            aiAdviceFeedbacks: aiFeedbackResult.deletedCount || 0,
            aiAdvicePageCaches: aiCacheResult.deletedCount || 0,
            operationLogs: opLogResult.deletedCount || 0,
            users: userResult.deletedCount || 0,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
