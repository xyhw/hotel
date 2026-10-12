import { Router } from 'express';
import dayjs from 'dayjs';
import { nanoid } from 'nanoid';

import { authenticate } from '../middleware/auth.mjs';
import User from '../models/User.mjs';
import CreditOrder from '../models/CreditOrder.mjs';
import CreditRechargeRequest from '../models/CreditRechargeRequest.mjs';
import { getPlanDefinitions, getPlanDefinition } from '../services/entitlements.mjs';
import {
  PLAN_MONTH_OPTIONS,
  buildPlanCreditOffers,
  calculatePlanCreditCost,
  consumeCredits,
  formatCreditOrder,
  formatCreditLedger,
  getCreditAccountSummary,
  listCreditLedgers,
  listCreditOrders,
  normalizeCreditPoints,
} from '../services/creditService.mjs';
import {
  RECHARGE_POINT_OPTIONS,
  getRechargeChannelDefinition,
  listRechargeChannels,
} from '../services/creditRechargeChannels.mjs';

const router = Router();

function formatRechargeRequest(row, user = {}) {
  const channelMeta = getRechargeChannelDefinition(row.channel, user);
  return {
    id: row._id,
    requestNo: row.requestNo,
    points: normalizeCreditPoints(row.points || 0) || 0,
    amountYuan: normalizeCreditPoints(row.points || 0) || 0,
    channel: row.channel || 'manual',
    channelName: channelMeta?.name || row.channel || '人工确认',
    channelStatus: channelMeta?.status || 'active',
    channelStatusText: channelMeta?.statusText || '',
    status: row.status || 'pending',
    note: row.note || '',
    adminNote: row.adminNote || '',
    processedAt: row.processedAt || null,
    creditedAt: row.creditedAt || null,
    createdAt: row.createdAt || null,
  };
}

router.get('/plans', authenticate, async (_req, res, next) => {
  try {
    // B4：三档套餐定义（8 权益组 × 17 字段）下发，供 H5 套餐对比页与权益门控使用
    const plans = await getPlanDefinitions();
    res.json({ plans });
  } catch (err) {
    next(err);
  }
});

router.get('/overview', authenticate, async (req, res, next) => {
  try {
    const [account, recentLedgers, recentOrders, recentRechargeRequests, planDefinitions] = await Promise.all([
      getCreditAccountSummary(req.user._id),
      listCreditLedgers(req.user._id, { limit: 20 }),
      listCreditOrders(req.user._id, { limit: 20 }),
      CreditRechargeRequest.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(10).lean(),
      getPlanDefinitions(),
    ]);

    res.json({
      account,
      planOffers: buildPlanCreditOffers(planDefinitions),
      recentLedgers: recentLedgers.map((row) => formatCreditLedger(row)),
      recentOrders: recentOrders.map((row) => formatCreditOrder(row)),
      recentRechargeRequests: recentRechargeRequests.map((row) => formatRechargeRequest(row, req.user)),
      rechargeOptions: RECHARGE_POINT_OPTIONS,
      rechargeChannels: listRechargeChannels(req.user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/recharge-requests', authenticate, async (req, res, next) => {
  const requestNo = `CR${dayjs().format('YYYYMMDDHHmmss')}${nanoid(6).toUpperCase()}`;

  try {
    const points = normalizeCreditPoints(req.body?.points);
    const channel = String(req.body?.channel || 'manual').trim() || 'manual';
    const note = String(req.body?.note || '').trim();
    const channelMeta = getRechargeChannelDefinition(channel, req.user);

    if (!Number.isFinite(points) || points <= 0) {
      return res.status(400).json({ error: '积分数量必须为正整数' });
    }
    if (!channelMeta || channelMeta.requestEnabled !== true) {
      return res.status(400).json({ error: '无效充值方式' });
    }

    const recentPending = await CreditRechargeRequest.countDocuments({
      userId: req.user._id,
      status: 'pending',
      createdAt: { $gte: dayjs().subtract(10, 'minute').toDate() },
      points,
      channel,
    });
    if (recentPending > 0) {
      return res.status(400).json({ error: '相同充值申请已提交，请等待管理员处理' });
    }

    const request = await CreditRechargeRequest.create({
      requestNo,
      userId: req.user._id,
      points,
      channel,
      note,
      status: 'pending',
    });

    const recentRechargeRequests = await CreditRechargeRequest.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    res.json({
      ok: true,
      request: formatRechargeRequest(request, req.user),
      recentRechargeRequests: recentRechargeRequests.map((row) => formatRechargeRequest(row, req.user)),
      message: '充值申请已提交，请等待管理员确认到账',
    });
  } catch (err) {
    next(err);
  }
});

router.post('/recharge-requests/:id/cancel', authenticate, async (req, res, next) => {
  try {
    const request = await CreditRechargeRequest.findOne({
      _id: req.params.id,
      userId: req.user._id,
    }).lean();

    if (!request) return res.status(404).json({ error: '充值申请不存在' });
    if (request.status !== 'pending') {
      return res.status(400).json({ error: '该充值申请已处理，不能取消' });
    }

    await CreditRechargeRequest.findByIdAndUpdate(request._id, {
      status: 'cancelled',
      processedAt: new Date(),
      adminNote: String(request.adminNote || ''),
    });

    const recentRechargeRequests = await CreditRechargeRequest.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    res.json({
      ok: true,
      recentRechargeRequests: recentRechargeRequests.map((row) => formatRechargeRequest(row, req.user)),
      message: '充值申请已取消',
    });
  } catch (err) {
    next(err);
  }
});

router.post('/purchase-plan', authenticate, async (req, res, next) => {
  const orderNo = `CP${dayjs().format('YYYYMMDDHHmmss')}${nanoid(6).toUpperCase()}`;

  try {
    const plan = String(req.body?.plan || '').trim();
    const months = Number(req.body?.months || 1);
    if (!plan) return res.status(400).json({ error: '缺少套餐编码' });
    if (!PLAN_MONTH_OPTIONS.includes(months)) {
      return res.status(400).json({ error: 'months 仅支持 1 / 3 / 6 / 12' });
    }

    const planDefinition = await getPlanDefinition(plan);
    if (!planDefinition || String(planDefinition.code || '') !== plan) {
      return res.status(400).json({ error: '无效套餐' });
    }
    if (plan === 'free') return res.status(400).json({ error: '免费版无需购买' });
    if (planDefinition.enabled === false) return res.status(400).json({ error: '当前套餐已停用' });

    const pointsCost = calculatePlanCreditCost(planDefinition, months);
    if (pointsCost <= 0) {
      return res.status(400).json({ error: '当前套餐暂未开放积分购买' });
    }

    const creditOrder = await CreditOrder.create({
      orderNo,
      userId: req.user._id,
      productType: 'plan',
      productCode: plan,
      months,
      pointsCost,
      status: 'pending',
      manualRefundRequired: true,
      createdBy: 'user',
    });

    try {
      const consumeResult = await consumeCredits({
        userId: req.user._id,
        points: pointsCost,
        reasonType: 'plan_purchase',
        note: `积分购买套餐 ${plan}`,
        relatedType: 'credit_order',
        relatedId: String(creditOrder._id),
        meta: { plan, months, orderNo },
      });

      const now = new Date();
      const carryExpiry = req.user.planExpiry && new Date(req.user.planExpiry) > now
        ? new Date(req.user.planExpiry)
        : now;
      const activatedUntil = dayjs(carryExpiry).add(months, 'month').toDate();

      await Promise.all([
        User.findByIdAndUpdate(req.user._id, {
          plan,
          planExpiry: activatedUntil,
        }),
        CreditOrder.findByIdAndUpdate(creditOrder._id, {
          status: 'paid',
          paidUsed: consumeResult.split.paidUsed,
          bonusUsed: consumeResult.split.bonusUsed,
          activatedAt: now,
          activatedUntil,
        }),
      ]);

      const [recentLedgers, recentOrders] = await Promise.all([
        listCreditLedgers(req.user._id, { limit: 20 }),
        listCreditOrders(req.user._id, { limit: 20 }),
      ]);

      res.json({
        ok: true,
        account: consumeResult.account,
        order: {
          ...formatCreditOrder({
            ...creditOrder.toObject(),
            status: 'paid',
            paidUsed: consumeResult.split.paidUsed,
            bonusUsed: consumeResult.split.bonusUsed,
            activatedAt: now,
            activatedUntil,
          }),
        },
        recentLedgers: recentLedgers.map((row) => formatCreditLedger(row)),
        recentOrders: recentOrders.map((row) => formatCreditOrder(row)),
        message: '已完成积分购买',
      });
    } catch (innerErr) {
      await CreditOrder.findByIdAndUpdate(creditOrder._id, {
        status: 'cancelled',
        note: String(innerErr?.message || 'cancelled'),
      }).catch(() => {});

      if (innerErr?.message === 'insufficient_credits') {
        return res.status(400).json({ error: '积分不足，请先充值或联系管理员加积分' });
      }
      if (innerErr?.message === 'invalid_points') {
        return res.status(400).json({ error: '积分数量无效' });
      }

      throw innerErr;
    }
  } catch (err) {
    next(err);
  }
});

export default router;
