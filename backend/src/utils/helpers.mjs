// src/utils/helpers.mjs
// 公共工具函数集

export function hasChinese(str) {
  return /[\u4e00-\u9fff]/.test(String(str || ''));
}

export function pickText(value) {
  if (value === null || value === undefined) return '';

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }

  if (Array.isArray(value)) {
    const options = value.map((v) => pickText(v)).filter(Boolean);
    if (options.length === 0) return '';
    const zh = options.find((v) => hasChinese(v));
    return zh || options[0];
  }

  if (typeof value === 'object') {
    const preferredKeys = ['0', 'zh', 'cn', 'zh_CN', 'nameZh', 'nameCN'];
    for (const key of preferredKeys) {
      if (value[key] !== undefined && value[key] !== null) {
        const t = pickText(value[key]);
        if (t) return t;
      }
    }

    const values = Object.values(value).map((v) => pickText(v)).filter(Boolean);
    if (values.length === 0) return '';
    const zh = values.find((v) => hasChinese(v));
    return zh || values[0];
  }

  return '';
}

export function sanitizeText(text) {
  return pickText(text).replace(/\|/g, '/').trim();
}

export function getStatus(quota) {
  const q = Number(quota ?? 0);
  if (q <= 0) return '已满';
  if (q <= 2) return '紧张';
  if (q <= 5) return '偏少';
  return '充足';
}

export function statusIcon(status) {
  const icons = {
    '已满': '🔴',
    '紧张': '⚠️',
    '偏少': '🟡',
    '充足': '🟢'
  };
  return icons[status] || '❓';
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function formatDate(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDateTime(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hour = String(d.getHours()).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

export function formatDateOnly(value) {
  if (!value) return '-';
  const ts = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : Number(value);
  if (!Number.isFinite(ts) || ts <= 0) return '-';
  const d = new Date(ts);
  return formatDate(d);
}

export function calculatePercentChange(oldVal, newVal) {
  if (oldVal === 0) return newVal === 0 ? 0 : 100;
  return ((newVal - oldVal) / oldVal) * 100;
}

export function normalizePrice(price) {
  return Number(price || 0);
}

export function normalizeQuota(quota) {
  return Math.max(0, Number(quota || 0));
}
