export const DEFAULT_PROVIDER_ID = 'jinjiang';

export const PROVIDER_DEFINITIONS = {
  jinjiang: {
    id: 'jinjiang',
    label: '锦江',
  },
  huazhu: {
    id: 'huazhu',
    label: '华住',
  },
  ctrip: {
    id: 'ctrip',
    label: '携程',
  },
};

export function normalizeProviderId(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw && PROVIDER_DEFINITIONS[raw]) return raw;
  return DEFAULT_PROVIDER_ID;
}

export function getProviderLabel(providerId) {
  const id = normalizeProviderId(providerId);
  return PROVIDER_DEFINITIONS[id]?.label || id;
}

export function buildStoredHotelId(providerId, providerHotelId) {
  const id = normalizeProviderId(providerId);
  const rawHotelId = String(providerHotelId || '').trim();
  if (!rawHotelId) return '';
  return id === DEFAULT_PROVIDER_ID ? rawHotelId : `${id}:${rawHotelId}`;
}

export function extractProviderHotelId(storedHotelId, providerId = DEFAULT_PROVIDER_ID) {
  const id = normalizeProviderId(providerId);
  const raw = String(storedHotelId || '').trim();
  if (!raw) return '';
  if (id !== DEFAULT_PROVIDER_ID && raw.startsWith(`${id}:`)) {
    return raw.slice(id.length + 1);
  }
  return raw;
}

export function inferProviderId(row = {}) {
  if (row?.providerId) return normalizeProviderId(row.providerId);
  const hotelId = String(row?.hotelId || '').trim();
  if (hotelId.startsWith('huazhu:')) return 'huazhu';
  if (hotelId.startsWith('ctrip:')) return 'ctrip';
  return DEFAULT_PROVIDER_ID;
}

export function normalizeProviderContext(row = {}) {
  const providerId = inferProviderId(row);
  const providerHotelId = String(row?.providerHotelId || '').trim() || extractProviderHotelId(row?.hotelId, providerId);
  const hotelId = String(row?.hotelId || '').trim() || buildStoredHotelId(providerId, providerHotelId);
  return {
    providerId,
    providerLabel: getProviderLabel(providerId),
    providerHotelId,
    hotelId,
  };
}
