// backend/src/services/magicAuthService.mjs
// 飞书专属安全免密登录服务（2026-10-27）：
// 1. 严格针对外部用户（LP）与内部用户：不走飞书易报 20010 的 OAuth 页面
// 2. 仅限飞书内置浏览器环境：User-Agent 校验（阻断 Chrome/Safari/微信等外部访问）
// 3. 专属 HMAC 身份签名：包含 userId + feishuOpenId + 有效期，不可篡改
// 4. 重复点击无感换票：有效期内（默认 24 小时）可反复打开，后台动态签发新 JWT

import 'dotenv/config';
import crypto from 'node:crypto';

function getMagicSecret() {
  return process.env.MAGIC_LOGIN_SECRET || process.env.JWT_SECRET || 'hotelradar_feishu_magic_secret_fallback';
}

export const DEFAULT_EXPIRES_IN_MS = 24 * 3600 * 1000; // 默认 24 小时内可重复免密

/**
 * 校验当前 HTTP 请求是否来自飞书客户端内置浏览器
 * @param {string} userAgent
 * @returns {boolean}
 */
export function isFeishuClient(userAgent) {
  const ua = String(userAgent || '');
  return /Feishu|Lark/i.test(ua);
}

/**
 * 针对指定用户签发专属免密凭证
 * @param {Object} params
 * @param {string} params.userId 系统用户 ID
 * @param {string} params.openId 飞书用户 openId
 * @param {number} [params.expiresInMs] 有效期（毫秒）
 * @returns {string} token 字符串格式: userId.openId.expireAt.signature
 */
export function createFeishuMagicToken({ userId, openId, expiresInMs = DEFAULT_EXPIRES_IN_MS }) {
  if (!userId) throw new Error('userId 不能为空');
  const cleanOpenId = String(openId || '').trim();
  const expireAt = Date.now() + expiresInMs;
  const payload = `${userId}:${cleanOpenId}:${expireAt}`;
  const sig = crypto.createHmac('sha256', getMagicSecret()).update(payload).digest('hex');
  return `${userId}.${cleanOpenId}.${expireAt}.${sig}`;
}

/**
 * 校验专属免密凭证并还原身份
 * @param {string} token
 * @returns {{ ok: boolean, userId?: string, openId?: string, error?: string }}
 */
export function verifyFeishuMagicToken(token) {
  const raw = String(token || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 4) {
    return { ok: false, error: '凭证格式无效' };
  }
  const [userId, openId, expireAtStr, sig] = parts;
  const expireAt = Number(expireAtStr);
  if (!expireAt || isNaN(expireAt) || Date.now() > expireAt) {
    return { ok: false, error: '免密凭证已过期，请在飞书中重新获取' };
  }
  const payload = `${userId}:${openId}:${expireAt}`;
  const expectedSig = crypto.createHmac('sha256', getMagicSecret()).update(payload).digest('hex');
  if (sig !== expectedSig) {
    return { ok: false, error: '凭证签名无效，禁止访问' };
  }
  return { ok: true, userId, openId, expireAt };
}
