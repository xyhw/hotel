// src/routes/wechat.mjs - 微信公众号路由
import { Router } from 'express';
import User from '../models/User.mjs';
import { ensureBaselineAlertRules } from '../services/alertRuleDefaults.mjs';
import { getUserEntitlements } from '../services/entitlements.mjs';
import { getCreditAccountSummary } from '../services/creditService.mjs';
import {
  generateOAuthUrl,
  getOAuthToken,
  verifySignature,
  loadConfig,
} from '../services/wechatMpService.mjs';

const router = Router();

const JWT_SECRET = (() => {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET 未配置，生产环境禁止启动');
  }
  return 'dev_secret';
})();
const JWT_EXPIRES = process.env.JWT_EXPIRES || '30d';

const H5_BASE_URL = process.env.H5_BASE_URL || 'https://hotelclaw.zhuojing.cc';

/**
 * 简单的 JWT token 签发（复用 auth.mjs 逻辑）
 */
import jwt from 'jsonwebtoken';

function signToken(user) {
  return jwt.sign(
    { userId: user._id, username: user.username || '', openid: user.openid || user.wechatOpenId || '' },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES }
  );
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
    emailVerified: user.emailVerified === true,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl || '',
    plan: user.plan,
    planExpiry: user.planExpiry,
    hotelLimit: entitlements.hotelLimit,
    competitorManageEnabled: entitlements.competitorManageEnabled === true,
    creditSummary,
    role: user.role,
    authProviders: deriveAuthProviders(user),
    wechatBound: Boolean(user.wechatOpenId || user.openid),
  };
}

/**
 * GET /api/wechat/mp/config
 * 返回公众号配置信息（供前端使用）
 */
router.get('/mp/config', async (req, res) => {
  const config = await loadConfig();
  if (!config.WX_MP_APPID) {
    return res.status(500).json({ error: '公众号未配置' });
  }

  res.json({
    appId: config.WX_MP_APPID,
    h5BaseUrl: H5_BASE_URL,
    oauthEnabled: true,
  });
});

/**
 * GET /api/wechat/mp/oauth-url
 * 生成微信网页授权 URL
 * @query {string} redirect - 授权后跳转地址
 * @query {string} scope - snsapi_base | snsapi_userinfo
 */
router.get('/mp/oauth-url', async (req, res, next) => {
  try {
    const { redirect = '/', scope = 'snsapi_base' } = req.query;
    const config = await loadConfig();

    if (!config.WX_MP_APPID) {
      return res.status(500).json({ error: '公众号未配置' });
    }

    const callbackUrl = `${H5_BASE_URL}/auth/callback`;
    const state = encodeURIComponent(redirect);

    const oauthUrl = await generateOAuthUrl({
      redirectUri: callbackUrl,
      state,
      scope,
    });

    res.json({ oauthUrl });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/wechat/mp/callback
 * 微信授权回调地址
 * @query {string} code - 微信返回的授权 code
 * @query {string} state - 自定义状态参数（原跳转地址）
 */
router.get('/mp/callback', async (req, res, next) => {
  try {
    const { code, state } = req.query;

    if (!code) {
      return res.status(400).json({ error: '缺少授权 code' });
    }

    // 通过 code 换取 openid
    const tokenData = await getOAuthToken(code);
    const { openid, unionid } = tokenData;

    // 查找或创建用户
    let user = await User.findOne({
      $or: [
        { openid },
        { wechatOpenId: openid },
        ...(unionid ? [{ wechatUnionId: unionid }] : []),
      ],
    });

    if (!user) {
      // 创建新用户
      user = await User.create({
        openid,
        wechatOpenId: openid,
        wechatUnionId: unionid || undefined,
        nickname: '微信用户',
        role: 'user',
        plan: 'free',
        isActive: true,
        authProviders: ['wechat'],
        lastLoginAt: new Date(),
      });

      // 为新用户创建默认预警规则
      await ensureBaselineAlertRules(user._id);
    } else {
      // 更新用户信息
      const updates = {
        openid,
        wechatOpenId: openid,
        lastLoginAt: new Date(),
        authProviders: deriveAuthProviders({ ...user.toObject?.(), ...user, wechatOpenId: openid }),
      };
      if (unionid && !user.wechatUnionId) {
        updates.wechatUnionId = unionid;
      }
      await User.findByIdAndUpdate(user._id, updates);
      user = await User.findById(user._id);
    }

    // 生成 JWT token
    const token = signToken(user);

    // 重定向回前端页面，带上 token
    const redirectPath = decodeURIComponent(state || '/');
    const redirectUrl = `${H5_BASE_URL}${redirectPath}?token=${token}&userId=${user._id}`;

    console.log(`[wechat] OAuth 成功: openid=${openid}, userId=${user._id}`);
    res.redirect(redirectUrl);
  } catch (err) {
    console.error('[wechat] OAuth 回调失败:', err.message);
    res.redirect(`${H5_BASE_URL}/login?error=auth_failed&message=${encodeURIComponent(err.message)}`);
  }
});

/**
 * GET /api/wechat/mp/bind
 * 绑定微信账号（需要已登录）
 */
router.get('/mp/bind', async (req, res, next) => {
  // 此接口需要 authenticate 中间件，暂时返回提示
  res.status(401).json({ error: '需要登录后才能绑定微信' });
});

/**
 * POST /api/wechat/mp/bind
 * 绑定微信到已有账号（账号密码登录后绑定）
 */
router.post('/mp/bind', async (req, res, next) => {
  // 复杂场景，后续实现
  res.status(501).json({ error: '功能开发中' });
});

/**
 * GET /api/wechat/mp/server
 * 微信公众号服务器验证（用于后台配置）
 * @query {string} signature - 微信签名
 * @query {string} timestamp - 时间戳
 * @query {string} nonce - 随机数
 * @query {string} echostr - 回显字符串
 */
router.get('/mp/server', async (req, res) => {
  const { signature, timestamp, nonce, echostr } = req.query;

  const isValid = await verifySignature(signature, timestamp, nonce);
  if (isValid) {
    console.log('[wechat] 服务器验证成功');
    res.send(echostr);
  } else {
    console.warn('[wechat] 服务器验证失败');
    res.status(403).send('验证失败');
  }
});

/**
 * POST /api/wechat/mp/server
 * 微信公众号消息推送（用于接收事件、消息等）
 */
router.post('/mp/server', async (req, res, next) => {
  try {
    const { signature, timestamp, nonce } = req.query;

    // 验证签名
    const isValid = await verifySignature(signature, timestamp, nonce);
    if (!isValid) {
      return res.status(403).send('验证失败');
    }

    const xml = req.body;

    // 解析 XML（简化处理，实际应使用 xml2js）
    const fromUserName = xml?.FromUserName?.[0] || '';
    const msgType = xml?.MsgType?.[0] || '';
    const event = xml?.Event?.[0] || '';

    console.log(`[wechat] 收到消息: FromUserName=${fromUserName}, MsgType=${msgType}, Event=${event}`);

    // 处理关注事件
    if (msgType === 'event' && event === 'subscribe') {
      // 用户关注公众号
      // 可以更新用户状态或记录日志
      console.log(`[wechat] 用户关注: openid=${fromUserName}`);
    }

    // 处理取消关注事件
    if (msgType === 'event' && event === 'unsubscribe') {
      console.log(`[wechat] 用户取消关注: openid=${fromUserName}`);
    }

    res.send('success');
  } catch (err) {
    console.error('[wechat] 消息处理失败:', err.message);
    res.send('success'); // 必须返回 success，否则微信会重试
  }
});

export default router;