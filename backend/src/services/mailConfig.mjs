import SystemConfig from '../models/SystemConfig.mjs';

function pickText(v) {
  return typeof v === 'string' ? v.trim() : '';
}

const DEFAULT_MAIL_CONFIG = {
  enabled: false,
  provider: 'postal',
  baseUrl: '',
  apiKey: '',
  fromAddress: '',
  fromName: 'HotelRadar',
  frontendBaseUrl: '',
  passwordReset: {
    subject: 'HotelRadar 密码重置',
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#222;">
  <p>{{nickname}}，</p>
  <p>我们收到了您的 HotelRadar 密码重置请求。</p>
  <p><a href="{{resetUrl}}">点击这里重置密码</a></p>
  <p>如果不是您本人操作，请忽略此邮件。</p>
  <p>该链接默认 30 分钟内有效。</p>
</div>`,
  },
  emailVerify: {
    subject: 'HotelRadar 邮箱验证',
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#222;">
  <p>{{nickname}}，</p>
  <p>请验证您的 HotelRadar 邮箱地址。</p>
  <p><a href="{{verifyUrl}}">点击这里完成邮箱验证</a></p>
  <p>如果不是您本人操作，请忽略此邮件。</p>
  <p>该链接默认 60 分钟内有效。</p>
</div>`,
  },
};

function normalizeTemplate(input = {}, defaults = {}) {
  return {
    subject: pickText(input?.subject) || defaults.subject || '',
    html: typeof input?.html === 'string' && input.html.trim()
      ? input.html.trim()
      : (defaults.html || ''),
  };
}

export function normalizeMailConfig(input = {}) {
  return {
    enabled: input?.enabled === true,
    provider: pickText(input?.provider) || DEFAULT_MAIL_CONFIG.provider,
    baseUrl: pickText(input?.baseUrl),
    apiKey: pickText(input?.apiKey),
    fromAddress: pickText(input?.fromAddress),
    fromName: pickText(input?.fromName) || DEFAULT_MAIL_CONFIG.fromName,
    frontendBaseUrl: pickText(input?.frontendBaseUrl),
    passwordReset: normalizeTemplate(input?.passwordReset, DEFAULT_MAIL_CONFIG.passwordReset),
    emailVerify: normalizeTemplate(input?.emailVerify, DEFAULT_MAIL_CONFIG.emailVerify),
  };
}

export async function getMailConfig() {
  const row = await SystemConfig.findOne({ key: 'mail.config' }).lean();
  return normalizeMailConfig(row?.value || {});
}

export async function saveMailConfig(input = {}, { preserveApiKey = true } = {}) {
  const existing = await getMailConfig();
  const merged = normalizeMailConfig({
    ...existing,
    ...input,
    passwordReset: { ...existing.passwordReset, ...(input?.passwordReset || {}) },
    emailVerify: { ...existing.emailVerify, ...(input?.emailVerify || {}) },
    apiKey: preserveApiKey && (input?.apiKey === undefined || input?.apiKey === '')
      ? existing.apiKey
      : input?.apiKey,
  });

  await SystemConfig.findOneAndUpdate(
    { key: 'mail.config' },
    { value: merged },
    { upsert: true, new: true }
  );

  return merged;
}

export function toMailConfigAdminDto(config) {
  return {
    enabled: !!config.enabled,
    provider: config.provider || DEFAULT_MAIL_CONFIG.provider,
    baseUrl: config.baseUrl || '',
    apiKeySet: Boolean(config.apiKey),
    fromAddress: config.fromAddress || '',
    fromName: config.fromName || DEFAULT_MAIL_CONFIG.fromName,
    frontendBaseUrl: config.frontendBaseUrl || '',
    passwordReset: normalizeTemplate(config.passwordReset, DEFAULT_MAIL_CONFIG.passwordReset),
    emailVerify: normalizeTemplate(config.emailVerify, DEFAULT_MAIL_CONFIG.emailVerify),
  };
}

export { DEFAULT_MAIL_CONFIG };
