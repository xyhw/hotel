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

// ③ 跨品牌候选品牌集（与后端 geoHotelSearch CROSS_BRAND_PROVIDER_IDS 对齐；携程不进）。
// 竞争圈候选文案/品牌 tab 均由此拼接，后续品牌集扩展只改这里。  
export const CROSS_BRAND_PROVIDER_IDS = ['jinjiang', 'huazhu']

export const CROSS_BRAND_LABEL_TEXT = CROSS_BRAND_PROVIDER_IDS.map((id) => providerLabel(id)).join('、')
