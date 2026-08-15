function trimString(value) {
  const text = String(value ?? '').trim();
  return text || '';
}

function numberOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function normalizeJinjiangDistanceMeters(value) {
  const text = trimString(value);
  if (!text) return null;

  const kmMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*km/i) || text.match(/([0-9]+(?:\.[0-9]+)?)\s*公里/);
  if (kmMatch) return Math.round(Number(kmMatch[1]) * 1000);

  const meterMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*m/i) || text.match(/([0-9]+(?:\.[0-9]+)?)\s*米/);
  if (meterMatch) return Math.round(Number(meterMatch[1]));

  const num = numberOrNull(text);
  if (num == null) return null;

  // 锦江附近酒店接口当前落库样本为公里小数，例如 0.6 / 2.2 / 4。
  if (num > 0 && num < 50) return Math.round(num * 1000);

  return Math.round(num);
}

export function normalizeProviderDistanceMeters(providerId, value) {
  const id = String(providerId || '').trim().toLowerCase();
  if (value == null || value === '') return null;
  if (id === 'jinjiang') return normalizeJinjiangDistanceMeters(value);

  const num = numberOrNull(value);
  return num == null ? null : Math.round(num);
}
