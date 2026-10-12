// frontend-h5/src/utils/providers.ts
// 供应商标签映射——与后端权威注册表 backend/src/services/providerCatalog.mjs 对齐：
// jinjiang=锦江 / huazhu=华住 / ctrip=携程。
// 存量旧数据 hotelId 无前缀（锦江早期数据）→ 未匹配时兜底「锦江」。
export const PROVIDER_LABELS: Record<string, string> = {
  jinjiang: '锦江',
  huazhu: '华住',
  ctrip: '携程',
}

export function providerLabel(providerId?: string | null): string {
  const id = String(providerId || '').trim()
  return PROVIDER_LABELS[id] || '锦江'
}
