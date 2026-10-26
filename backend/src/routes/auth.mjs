// src/routes/auth.mjs - 认证 / 账号体系
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import User from '../models/User.mjs';
import AibotBot from '../models/AibotBot.mjs';
import AibotBinding from '../models/AibotBinding.mjs';
import UserGroup from '../models/UserGroup.mjs';
import { authLimiter } from '../middleware/rateLimiter.mjs';
import { getCreditAccountSummary } from '../services/creditService.mjs';
import { getUserEntitlements } from '../services/entitlements.mjs';
import { ensureBaselineAlertRules } from '../services/alertRuleDefaults.mjs';
import { buildEmailVerifyUrl, buildPasswordResetUrl, sendEmailVerifyMail, sendPasswordResetMail } from '../services/authMail.mjs';
import { normalizePhone, isValidPhone } from '../util/phone.mjs';
import { authenticate } from '../middleware/auth.mjs';
const router = Router();
const JWT_SECRET = (() => {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET 未配置，生产环境禁止启动');
  }
  return 'dev_secret';
})();
const JWT_EXPIRES = process.env.JWT_EXPIRES || '30d';

function normalizeEmail(value) {
  const v = String(value || '').trim().toLowerCase();
  return v || undefined;
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ''));
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function deriveAuthProviders(user) {
  const set = new Set(Array.isArray(user?.authProviders) ? user.authProviders : []);
  if (user?.passwordHash) set.add('password');
  if (user?.wechatOpenId || user?.openid) set.add('wechat');
  return Array.from(set);
}

async function toUserPayload(user) {
  const [entitlements, creditSummary] = await Promise.all([
    getUserEntitlements(user),
    getCreditAccountSummary(user._id),
  ]);
  return {
    id: user._id,
    username: user.username || '',
    email: user.email || '',
    phone: user.phone || '',
    emailVerified: user.emailVerified === true,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl || '',
    plan: user.plan,
    planExpiry: user.planExpiry,
    hotelLimit: entitlements.hotelLimit,
    // B1 验收补齐：17 字段 entitlements 全量下发（过期付费档按 free 结算），前端 B4 门控/套餐页统一数据源
    entitlements,
    creditSummary,
    role: user.role,
    authProviders: deriveAuthProviders(user),
    wechatBound: Boolean(user.wechatOpenId || user.openid),
  };
}

async function markLoginSuccess(user) {
  await User.findByIdAndUpdate(user._id, {
    lastLoginAt: new Date(),
    authProviders: deriveAuthProviders(user),
  });
}

function signToken(user) {
  return jwt.sign(
    { userId: user._id, username: user.username || '', openid: user.openid || user.wechatOpenId || '' },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES }
  );
}

function respondWechatAuthDisabled(res, action = '微信登录') {
  return res.status(410).json({ error: `${action}功能已下线，请使用账号密码登录` });
}

async function issueEmailVerify(user) {
  if (!user?.email) return { ok: false, message: '未绑定邮箱' };
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expireAt = new Date(Date.now() + 60 * 60 * 1000);
  await User.findByIdAndUpdate(user._id, {
    emailVerifyTokenHash: tokenHash,
    emailVerifyExpireAt: expireAt,
    emailVerified: false,
    emailVerifiedAt: null,
  });
  const verifyUrl = await buildEmailVerifyUrl({ token: rawToken, email: user.email });
  const delivery = await sendEmailVerifyMail({ email: user.email, nickname: user.nickname || user.username, verifyUrl });
  return {
    ok: true,
    message: '验证邮件已发送',
    devVerifyUrl: process.env.NODE_ENV === 'production' ? undefined : delivery?.verifyUrl || verifyUrl,
  };
}

async function issuePasswordReset(user) {
  if (!user?.email) return { ok: true, message: '如果邮箱存在，我们已发送重置邮件' };
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expireAt = new Date(Date.now() + 30 * 60 * 1000);
  await User.findByIdAndUpdate(user._id, {
    passwordResetTokenHash: tokenHash,
    passwordResetExpireAt: expireAt,
  });
  const resetUrl = await buildPasswordResetUrl({ token: rawToken, email: user.email });
  const delivery = await sendPasswordResetMail({ email: user.email, nickname: user.nickname || user.username, resetUrl });
  return {
    ok: true,
    message: '如果邮箱存在，我们已发送重置邮件',
    devResetUrl: process.env.NODE_ENV === 'production' ? undefined : delivery?.resetUrl || resetUrl,
  };
}

// POST /api/auth/register
router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const nickname = String(req.body?.nickname || '').trim();
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);

    if (!username || username.length < 3 || username.length > 32) {
      return res.status(400).json({ error: '用户名长度需在 3~32 之间' });
    }
    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
      return res.status(400).json({ error: '用户名仅支持字母/数字/下划线' });
    }
    if (!password || password.length < 6 || password.length > 72) {
      return res.status(400).json({ error: '密码长度需在 6~72 之间' });
    }
    if (email && !isValidEmail(email)) {
      return res.status(400).json({ error: '邮箱格式不正确' });
    }
    if (phone && !isValidPhone(phone)) {
      return res.status(400).json({ error: '手机号格式不正确' });
    }

    const [existsUsername, existsEmail, existsPhone] = await Promise.all([
      User.findOne({ username }),
      email ? User.findOne({ email }) : null,
      phone ? User.findOne({ phone }) : null,
    ]);
    if (existsUsername) return res.status(409).json({ error: '用户名已存在' });
    if (existsEmail) return res.status(409).json({ error: '邮箱已存在' });
    if (existsPhone) return res.status(409).json({ error: '手机号已被绑定' });

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      username,
      email,
      emailVerified: false,
      phone: phone || undefined,
      passwordHash,
      nickname: nickname || username,
      role: 'user',
      plan: 'free',
      isActive: true,
      authProviders: ['password'],
      lastLoginAt: new Date(),
    });

    await ensureBaselineAlertRules(user._id);
    const token = signToken(user);
    res.json({ token, user: await toUserPayload(user) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const account = String(req.body?.username || req.body?.account || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!account || !password) return res.status(400).json({ error: '缺少用户名/邮箱或密码' });

    const user = await User.findOne({ $or: [{ username: account }, { email: account }] });
    if (!user || !user.passwordHash) return res.status(401).json({ error: '用户名或密码错误' });
    if (!user.isActive) return res.status(403).json({ error: '账户已禁用' });

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: '用户名或密码错误' });

    await ensureBaselineAlertRules(user._id);
    await markLoginSuccess(user);
    const token = signToken(user);
    res.json({ token, user: await toUserPayload(user) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/wx-login
router.post('/wx-login', authLimiter, async (_req, res) => {
  respondWechatAuthDisabled(res, '微信登录');
});

router.get('/wechat/h5-authorize-url', authLimiter, async (_req, res) => {
  respondWechatAuthDisabled(res, '微信登录');
});

router.get('/me', authenticate, async (req, res) => {
  const u = req.user;
  const [entitlements, creditSummary] = await Promise.all([
    getUserEntitlements(u),
    getCreditAccountSummary(u._id),
  ]);
  res.json({
    id: u._id,
    username: u.username || '',
    email: u.email || '',
    emailVerified: u.emailVerified === true,
    nickname: u.nickname,
    avatarUrl: u.avatarUrl,
    role: u.role,
    plan: u.plan,
    planExpiry: u.planExpiry,
    planActive: u.isPlanActive(),
    hotelLimit: entitlements.hotelLimit,
    // B1 验收补齐：17 字段 entitlements 全量下发（过期付费档按 free 结算），前端 B4 门控统一数据源
    entitlements,
    creditSummary,
    authProviders: deriveAuthProviders(u),
    wechatBound: Boolean(u.wechatOpenId || u.openid),
  });
});

// 群通知(aibot)可用性:可用机器人(自己的 + 组织共享的 + 所属组的) + 通知就绪群数
async function countAibotAvailability(userId) {
  const myGroups = await UserGroup.find({ userIds: userId }).select('botRef').lean();
  const groupBotIds = myGroups.map((g) => g.botRef).filter(Boolean);
  const aibotBotCount = await AibotBot.countDocuments({
    $or: [
      { userId },
      { shared: true },
      ...(groupBotIds.length ? [{ _id: { $in: groupBotIds } }] : []),
    ],
    status: 'active',
  });
  const aibotActiveCount = await AibotBinding.countDocuments({
    userId,
    $or: [{ webhookKey: { $ne: '' } }, { status: 'active' }],
  });
  return { aibotBotCount, aibotActiveCount };
}

// 全局告警策略与采集播报配置；个人群 Webhook 不再作为告警通道配置。
router.get('/me/notification-config', authenticate, async (req, res) => {
  const u = await User.findById(req.user._id);
  if (!u) return res.status(401).json({ error: '用户不存在' });
  const { aibotBotCount, aibotActiveCount } = await countAibotAvailability(u._id);
  res.json({
    alertPushMode: u.alertPushMode === 'both' || u.alertPushMode === 'group' ? 'both' : 'private',
    scrapeNotifyMode: u.scrapeNotifyMode || 'every',
    aibotBotCount,
    aibotActiveCount,
  });
});

// 更新全局告警策略与采集播报频率。
router.patch('/me/notification-config', authenticate, async (req, res, next) => {
  try {
    const { alertPushMode, scrapeNotifyMode } = req.body || {};
    const u = await User.findById(req.user._id);
    if (!u) return res.status(401).json({ error: '用户不存在' });

    if (['pushChannel', 'wecomBotKey', 'wecomMentionMobile'].some((key) => req.body?.[key] !== undefined)) {
      return res.status(400).json({ error: '告警通道改由全局/门店告警策略配置，个人群 Webhook 已停用' });
    }

    const update = {};

    if (alertPushMode !== undefined) {
      if (!['private', 'both'].includes(alertPushMode)) {
        return res.status(400).json({ error: 'alertPushMode 仅支持 private / both' });
      }
      update.alertPushMode = alertPushMode;
    }

    if (scrapeNotifyMode !== undefined) {
      if (!['every', 'daily', 'alerts_only'].includes(scrapeNotifyMode)) {
        return res.status(400).json({ error: 'scrapeNotifyMode 仅支持 every / daily / alerts_only' });
      }
      update.scrapeNotifyMode = scrapeNotifyMode;
    }

    if (Object.keys(update).length) {
      await User.findByIdAndUpdate(u._id, { $set: update });
    }
    const fresh = await User.findById(u._id);
    const { aibotBotCount, aibotActiveCount } = await countAibotAvailability(fresh._id);
    res.json({
      ok: true,
      alertPushMode: fresh.alertPushMode === 'both' || fresh.alertPushMode === 'group' ? 'both' : 'private',
      scrapeNotifyMode: fresh.scrapeNotifyMode || 'every',
      aibotBotCount,
      aibotActiveCount,
    });
  } catch (err) {
    next(err);
  }
});

// 绑定自验证:立刻向企微群发一条测试消息,群内亲见才算绑定成功
router.post('/me/wecom-bot/test', authenticate, async (_req, res) => {
  res.status(410).json({ error: '个人群 Webhook 已停用，请在门店群绑定中配置群通知' });
});

router.patch('/profile', authenticate, async (req, res, next) => {
  try {
    const { nickname, avatarUrl } = req.body;
    const update = {};
    if (nickname !== undefined) update.nickname = nickname;
    if (avatarUrl !== undefined) update.avatarUrl = avatarUrl;
    // 手机号（非必填，2026-10-26）：老用户后补绑定，用于飞书机器人自动匹配；传空串/null 清除绑定。
    if (req.body?.phone !== undefined) {
      const phone = normalizePhone(req.body?.phone);
      if (phone && !isValidPhone(phone)) {
        return res.status(400).json({ error: '手机号格式不正确' });
      }
      if (phone) {
        const exists = await User.findOne({ phone, _id: { $ne: req.user._id } });
        if (exists) return res.status(409).json({ error: '手机号已被绑定' });
        update.phone = phone;
      } else {
        update.phone = undefined; // 清除绑定（sparse 索引下不占唯一位）
      }
    }
    await User.findByIdAndUpdate(req.user._id, update);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.patch('/email', authenticate, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: '邮箱格式不正确' });
    }
    const exists = await User.findOne({ email, _id: { $ne: req.user._id } });
    if (exists) return res.status(409).json({ error: '邮箱已被占用' });

    await User.findByIdAndUpdate(req.user._id, {
      email,
      emailVerified: false,
      emailVerifiedAt: null,
      emailVerifyTokenHash: undefined,
      emailVerifyExpireAt: null,
    });
    res.json({ ok: true, email, emailVerified: false, message: '邮箱已更新，请发送验证邮件完成校验' });
  } catch (err) {
    next(err);
  }
});

router.post('/send-email-verification', authenticate, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).lean();
    if (!user?.email) return res.status(400).json({ error: '当前账号未绑定邮箱' });
    const result = await issueEmailVerify(user);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/verify-email', authLimiter, async (req, res, next) => {
  try {
    const token = String(req.body?.token || '');
    if (!token) return res.status(400).json({ error: '缺少验证 token' });
    const tokenHash = hashToken(token);
    const user = await User.findOne({
      emailVerifyTokenHash: tokenHash,
      emailVerifyExpireAt: { $gt: new Date() },
      isActive: true,
    });
    if (!user) return res.status(400).json({ error: '验证链接无效或已过期' });

    await User.findByIdAndUpdate(user._id, {
      emailVerified: true,
      emailVerifiedAt: new Date(),
      emailVerifyTokenHash: undefined,
      emailVerifyExpireAt: null,
    });
    res.json({ ok: true, message: '邮箱验证成功' });
  } catch (err) {
    next(err);
  }
});

router.patch('/password', authenticate, async (req, res, next) => {
  try {
    const hasPassword = Boolean(req.user.passwordHash);
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!newPassword) return res.status(400).json({ error: hasPassword ? '缺少当前密码或新密码' : '缺少新密码' });
    if (hasPassword && !currentPassword) return res.status(400).json({ error: '缺少当前密码或新密码' });
    if (newPassword.length < 6 || newPassword.length > 72) return res.status(400).json({ error: '新密码长度需在 6~72 之间' });

    if (hasPassword) {
      const ok = await bcrypt.compare(currentPassword, req.user.passwordHash);
      if (!ok) return res.status(401).json({ error: '当前密码错误' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await User.findByIdAndUpdate(req.user._id, {
      passwordHash,
      authProviders: deriveAuthProviders({ ...req.user.toObject?.(), ...req.user, passwordHash }),
    });
    res.json({ ok: true, message: hasPassword ? '密码已更新' : '密码已设置' });
  } catch (err) {
    next(err);
  }
});

router.post('/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: '邮箱格式不正确' });
    }

    const user = await User.findOne({ email, isActive: true });
    if (!user) {
      return res.json({ ok: true, message: '如果邮箱存在，我们已发送重置邮件' });
    }

    const result = await issuePasswordReset(user);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', authLimiter, async (req, res, next) => {
  try {
    const token = String(req.body?.token || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!token || !newPassword) return res.status(400).json({ error: '缺少 token 或新密码' });
    if (newPassword.length < 6 || newPassword.length > 72) return res.status(400).json({ error: '新密码长度需在 6~72 之间' });

    const tokenHash = hashToken(token);
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpireAt: { $gt: new Date() },
      isActive: true,
    });
    if (!user) return res.status(400).json({ error: '重置链接无效或已过期' });

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await User.findByIdAndUpdate(user._id, {
      passwordHash,
      passwordResetTokenHash: undefined,
      passwordResetExpireAt: null,
      authProviders: deriveAuthProviders({ ...user.toObject?.(), ...user, passwordHash }),
    });

    res.json({ ok: true, message: '密码已重置，请重新登录' });
  } catch (err) {
    next(err);
  }
});

// 飞书免密登录（2026-10-26）：magic token 一次性兑换 JWT。
// 链接不含 JWT——token 泄露最多被消费一次，10 分钟后失效。
router.post('/magic-login', authLimiter, async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (!token || token.length > 128) return res.status(400).json({ error: '链接无效' });

    const user = await User.findOne({
      magicLoginTokenHash: hashToken(token),
      magicLoginExpireAt: { $gt: new Date() },
      isActive: true,
    });
    if (!user) return res.status(401).json({ error: '链接已失效，请回飞书重新发送「登录」获取新链接' });

    // 用后即焚：兑换成功立即作废
    await User.findByIdAndUpdate(user._id, {
      magicLoginTokenHash: undefined,
      magicLoginExpireAt: null,
    });

    const jwt = signToken(user);
    res.json({ token: jwt, user: await toUserPayload(user) });
  } catch (err) {
    next(err);
  }
});

router.post('/wechat/bind', authenticate, async (_req, res) => {
  respondWechatAuthDisabled(res, '微信绑定');
});

router.post('/wechat/unbind', authenticate, async (_req, res) => {
  respondWechatAuthDisabled(res, '微信绑定');
});

async function devLoginHandler(req, res, next) {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: '生产环境禁止 dev-login' });
    }

    const openid = req.query?.openid || req.body?.openid || process.env.MOCK_OPENID;
    if (!openid) {
      return res.status(400).json({ error: '缺少 openid（可通过 query/body 传入，或配置 MOCK_OPENID）' });
    }

    let user = await User.findOne({ $or: [{ openid }, { wechatOpenId: openid }] });
    if (!user) {
      user = await User.create({
        openid,
        wechatOpenId: openid,
        nickname: 'Dev User',
        role: 'admin',
        plan: 'pro',
        authProviders: ['wechat'],
        lastLoginAt: new Date(),
        planExpiry: new Date(Date.now() + 365 * 86400000)
      });
    } else {
      const updates = {
        openid,
        wechatOpenId: openid,
        lastLoginAt: new Date(),
      };
      if (user.role !== 'admin') updates.role = 'admin';
      if (user.plan === 'free') updates.plan = 'pro';
      if (!user.planExpiry || user.planExpiry < new Date()) {
        updates.planExpiry = new Date(Date.now() + 365 * 86400000);
      }
      updates.authProviders = deriveAuthProviders({ ...user.toObject?.(), ...user, wechatOpenId: openid });
      await User.findByIdAndUpdate(user._id, updates);
      user = await User.findById(user._id);
    }

    await ensureBaselineAlertRules(user._id);
    const token = signToken(user);
    res.json({ token, user: await toUserPayload(user) });
  } catch (err) {
    next(err);
  }
}

router.get('/dev-login', devLoginHandler);
router.post('/dev-login', devLoginHandler);

export default router;
