// src/routes/orders.mjs - legacy cash-order compatibility only
import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';
import Order from '../models/Order.mjs';
import User from '../models/User.mjs';
import dayjs from 'dayjs';
import { verifyWechatSignature } from '../services/wechatPayService.mjs';

const router = Router();

// GET /api/orders - 历史现金订单列表（兼容保留）
router.get('/', authenticate, async (req, res, next) => {
  try {
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const limitNum = Math.min(100, Math.max(1, Number(req.query.limit || 10)));
    const query = { userId: req.user._id };
    const [total, orders] = await Promise.all([
      Order.countDocuments(query),
      Order.find(query).sort({ createdAt: -1 }).skip((pageNum - 1) * limitNum).limit(limitNum),
    ]);
    res.json({
      legacyMode: true,
      cashDirectPurchaseDisabled: true,
      message: '现金直购已下线，请先充值积分，再通过积分购买套餐。',
      orders,
      total,
      page: pageNum,
      limit: limitNum,
    });
  } catch (err) { next(err); }
});

// POST /api/orders/create - legacy disabled
router.post('/create', authenticate, async (req, res, next) => {
  try {
    res.status(410).json({
      legacyMode: true,
      cashDirectPurchaseDisabled: true,
      error: '现金直购已下线，请先充值积分，再通过积分购买套餐。',
    });
  } catch (err) { next(err); }
});

// POST /api/orders/notify - legacy callback compatibility for historical pending orders
router.post('/notify', async (req, res, next) => {
  try {
    // 验证微信签名（生产必须通过；开发可放行 mock）
    const headers = req.headers;
    const body = JSON.stringify(req.body);
    const signatureOk = verifyWechatSignature(headers, body);
    if (!signatureOk && process.env.NODE_ENV === 'production') {
      return res.status(401).json({ code: 'FAIL' });
    }

    const { resource } = req.body || {};
    if (!resource) return res.json({ code: 'SUCCESS' });

    // 兼容“明文回调”(开发) 与“已解密数据对象”(生产集成后)
    const orderId = resource.out_trade_no || resource.orderId;
    const tradeState = resource.trade_state || resource.tradeState;
    const transactionId = resource.transaction_id || resource.transactionId;

    if (!orderId || tradeState !== 'SUCCESS') {
      return res.json({ code: 'SUCCESS' });
    }

    const order = await Order.findOne({ orderId });
    if (!order || order.status === 'paid') return res.json({ code: 'SUCCESS' });

    const expiry = dayjs().add(order.months, 'month').toDate();
    await Order.findByIdAndUpdate(order._id, {
      status: 'paid',
      wxOrderId: transactionId || order.wxOrderId || '',
      paidAt: new Date(),
      expiry,
    });

    await User.findByIdAndUpdate(order.userId, {
      plan: order.plan,
      planExpiry: expiry,
    });

    console.log(`[order] ✅ 订单 ${orderId} 支付成功，升级为 ${order.plan}`);
    res.json({ code: 'SUCCESS' });
  } catch (err) { next(err); }
});

export default router;
