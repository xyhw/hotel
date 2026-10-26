import axios from 'axios';
import { getMailConfig, normalizeMailConfig } from './mailConfig.mjs';

function fillTemplate(template, variables = {}) {
  return String(template || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => {
    const value = variables[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

async function getResolvedMailConfig(overrideConfig) {
  if (overrideConfig) return normalizeMailConfig(overrideConfig);
  try {
    const dbConfig = await getMailConfig();
    return dbConfig || null;
  } catch {
    return null;
  }
}

export async function getFrontendBaseUrl() {
  const dbConfig = await getResolvedMailConfig();
  return String(
    dbConfig?.frontendBaseUrl
    || process.env.H5_BASE_URL
    || process.env.FRONTEND_H5_BASE_URL
    || process.env.APP_BASE_URL
    || 'http://127.0.0.1:5174'
  ).replace(/\/$/, '');
}

// 统一 H5 链接构造（new URL 对非法 base 会 throw，统一在此包裹并给出可定位的错误）
async function buildFrontendPathUrl(pathname, params = {}) {
  try {
    const url = new URL(`${await getFrontendBaseUrl()}${pathname}`);
    for (const [k, v] of Object.entries(params)) {
      if (v) url.searchParams.set(k, String(v));
    }
    return url.toString();
  } catch (err) {
    throw new Error(`前端地址配置无效（${pathname}）: ${err?.message || err}`);
  }
}

export async function buildPasswordResetUrl({ token, email }) {
  return buildFrontendPathUrl('/reset-password', { token, email });
}

export async function buildEmailVerifyUrl({ token, email }) {
  return buildFrontendPathUrl('/verify-email', { token, email });
}

// 飞书免密登录（2026-10-26）：一次性 magic token 的 H5 落地链接
export async function buildMagicLoginUrl(token) {
  return buildFrontendPathUrl('/auth/callback', { token });
}

async function sendViaPostal({ baseUrl, apiKey, from, to, subject, html }) {
  if (!baseUrl || !apiKey || !from) return null;

  const endpoint = `${String(baseUrl).replace(/\/$/, '')}/api/v1/send/message`;
  await axios.post(endpoint, {
    from,
    to: [to],
    subject,
    html_body: html,
    plain_body: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  }, {
    headers: {
      'X-Server-API-Key': apiKey,
      'Content-Type': 'application/json',
    },
    timeout: 10000,
  });

  return { mode: 'postal', delivered: true };
}

async function sendViaResend({ apiKey, from, to, subject, html }) {
  if (!apiKey || !from) return null;

  await axios.post('https://api.resend.com/emails', {
    from,
    to: [to],
    subject,
    html,
  }, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    timeout: 10000,
  });

  return { mode: 'resend', delivered: true };
}

async function sendMail({ to, subject, html, config: overrideConfig }) {
  const dbConfig = await getResolvedMailConfig(overrideConfig);
  const envApiKey = String(process.env.RESEND_API_KEY || '').trim();
  const envFrom = String(process.env.AUTH_MAIL_FROM || '').trim();

  const provider = String(dbConfig?.provider || '').trim().toLowerCase();
  const enabled = dbConfig?.enabled === true;
  const fromAddress = String(dbConfig?.fromAddress || '').trim() || envFrom;
  const fromName = String(dbConfig?.fromName || '').trim();
  const from = fromName && fromAddress ? `${fromName} <${fromAddress}>` : fromAddress;
  const apiKey = String(dbConfig?.apiKey || '').trim();
  const baseUrl = String(dbConfig?.baseUrl || '').trim();

  if (enabled && provider === 'postal') {
    const sent = await sendViaPostal({ baseUrl, apiKey, from, to, subject, html });
    if (sent) return sent;
  }

  if (enabled && provider === 'resend') {
    const sent = await sendViaResend({ apiKey, from, to, subject, html });
    if (sent) return sent;
  }

  const resendFallback = await sendViaResend({ apiKey: envApiKey, from: envFrom, to, subject, html });
  if (resendFallback) return resendFallback;

  return null;
}

export async function sendPasswordResetMail({ email, nickname, resetUrl, config: overrideConfig }) {
  const dbConfig = await getResolvedMailConfig(overrideConfig);
  const subject = dbConfig?.passwordReset?.subject || 'HotelRadar 密码重置';
  const template = dbConfig?.passwordReset?.html || `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222;">
      <p>{{nickname}}，</p>
      <p>我们收到了您的 HotelRadar 密码重置请求。</p>
      <p><a href="{{resetUrl}}">点击这里重置密码</a></p>
      <p>如果不是您本人操作，请忽略此邮件。</p>
      <p>该链接默认 30 分钟内有效。</p>
    </div>
  `;
  const html = fillTemplate(template, {
    nickname: nickname || '您好',
    resetUrl,
    email,
  });

  const sent = await sendMail({ to: email, subject, html, config: overrideConfig });
  if (sent) return sent;

  console.log('[authMail] password reset mail fallback(log only)', JSON.stringify({ email, resetUrl }));
  return { mode: 'log', delivered: false, resetUrl };
}

export async function sendEmailVerifyMail({ email, nickname, verifyUrl, config: overrideConfig }) {
  const dbConfig = await getResolvedMailConfig(overrideConfig);
  const subject = dbConfig?.emailVerify?.subject || 'HotelRadar 邮箱验证';
  const template = dbConfig?.emailVerify?.html || `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222;">
      <p>{{nickname}}，</p>
      <p>请验证您的 HotelRadar 邮箱地址。</p>
      <p><a href="{{verifyUrl}}">点击这里完成邮箱验证</a></p>
      <p>如果不是您本人操作，请忽略此邮件。</p>
      <p>该链接默认 60 分钟内有效。</p>
    </div>
  `;
  const html = fillTemplate(template, {
    nickname: nickname || '您好',
    verifyUrl,
    email,
  });

  const sent = await sendMail({ to: email, subject, html, config: overrideConfig });
  if (sent) return sent;

  console.log('[authMail] email verify mail fallback(log only)', JSON.stringify({ email, verifyUrl }));
  return { mode: 'log', delivered: false, verifyUrl };
}

export async function sendMailTest({
  email,
  nickname,
  config: overrideConfig,
  kind = 'passwordReset',
}) {
  const testEmail = String(email || '').trim();
  if (!testEmail) {
    const err = new Error('测试邮箱不能为空');
    err.status = 400;
    throw err;
  }

  if (kind === 'emailVerify') {
    const verifyUrl = await buildEmailVerifyUrl({ token: 'mail-test-token', email: testEmail });
    return sendEmailVerifyMail({
      email: testEmail,
      nickname: nickname || '测试用户',
      verifyUrl,
      config: overrideConfig,
    });
  }

  const resetUrl = await buildPasswordResetUrl({ token: 'mail-test-token', email: testEmail });
  return sendPasswordResetMail({
    email: testEmail,
    nickname: nickname || '测试用户',
    resetUrl,
    config: overrideConfig,
  });
}
