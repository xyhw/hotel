// src/routes/wechat.mjs - 微信公众号路由（通知/服务器链路；登录链路已下线）
import { Router } from 'express';
import {
  verifySignature,
  loadConfig,
} from '../services/wechatMpService.mjs';

const router = Router();

const H5_BASE_URL = process.env.H5_BASE_URL || 'https://hotelclaw.zhuojing.cc';

/**
 * GET /api/wechat/mp/config
 * 返回公众号配置信息（供前端使用）
 * 登录能力已下线，仅保留探针字段 oauthEnabled: false
 */
router.get('/mp/config', async (_req, res) => {
  const config = await loadConfig();
  res.json({
    appId: config.WX_MP_APPID || '',
    h5BaseUrl: H5_BASE_URL,
    oauthEnabled: false, // 微信一键登录已下线
  });
});

/**
 * GET /api/wechat/mp/oauth-url — 已下线
 * 微信一键登录暂时关闭，返回 410 与 auth.mjs 下线桩保持一致
 */
router.get('/mp/oauth-url', async (_req, res) => {
  res.status(410).json({ error: '微信登录功能已下线，请使用账号密码登录' });
});

/**
 * GET /api/wechat/mp/callback — 已下线
 * 微信一键登录暂时关闭，阻断授权回调（含自动建号），返回 410
 */
router.get('/mp/callback', async (_req, res) => {
  res.status(410).json({ error: '微信登录功能已下线，请使用账号密码登录' });
});

/**
 * GET /api/wechat/mp/bind — 已下线
 * 微信一键登录暂时关闭，绑定入口同步返回 410
 */
router.get('/mp/bind', async (_req, res) => {
  res.status(410).json({ error: '微信绑定功能已下线，请使用账号密码登录' });
});

/**
 * POST /api/wechat/mp/bind — 已下线
 * 微信一键登录暂时关闭，绑定入口同步返回 410
 */
router.post('/mp/bind', async (_req, res) => {
  res.status(410).json({ error: '微信绑定功能已下线，请使用账号密码登录' });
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
router.post('/mp/server', async (req, res, _next) => {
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