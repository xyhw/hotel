import { getActiveProviders } from './scrapeProviders/registry.mjs';
import { getProviderLabel, normalizeProviderId } from './providerCatalog.mjs';
import { calculateDistance, formatDistance } from '../utils/geo.mjs';

function toFiniteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function dedupeRows(rows = []) {
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    const key = String(row?.hotelId || row?.providerHotelId || row?.name || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(row);
  }
  return result;
}

export function normalizeGeoHotelRow(row = {}, origin = {}) {
  const targetLat = toFiniteNumberOrNull(origin.lat);
  const targetLng = toFiniteNumberOrNull(origin.lng);
  const providerId = normalizeProviderId(row.providerId || '');
  const providerLabel = getProviderLabel(providerId);
  const rowLat = toFiniteNumberOrNull(row.lat);
  const rowLng = toFiniteNumberOrNull(row.lng);
  const explicitDistance = toFiniteNumberOrNull(row.distance);
  const distance = targetLat != null && targetLng != null && rowLat != null && rowLng != null
    ? calculateDistance(targetLat, targetLng, rowLat, rowLng)
    : explicitDistance;

  return {
    hotelId: String(row.hotelId || '').trim(),
    providerId,
    providerLabel,
    providerHotelId: String(row.providerHotelId || '').trim(),
    name: String(row.name || row.hotelName || '').trim(),
    brand: String(row.brand || '').trim(),
    city: String(row.city || '').trim(),
    cityCode: String(row.cityCode || '').trim(),
    address: String(row.address || '').trim(),
    lat: rowLat,
    lng: rowLng,
    distance,
    distanceText: distance == null ? '' : formatDistance(distance),
    price: row.price ?? row.minPrice ?? row.lowestPrice ?? null,
    searchSource: String(row.geoSearchMode || row.searchSource || '').trim(),
  };
}

export function sortGeoHotelRows(rows = []) {
  return [...rows].sort((a, b) => {
    const distanceDiff = Number(a.distance ?? Number.POSITIVE_INFINITY) - Number(b.distance ?? Number.POSITIVE_INFINITY);
    if (distanceDiff !== 0) return distanceDiff;

    const providerDiff = String(a.providerId || '').localeCompare(String(b.providerId || ''));
    if (providerDiff !== 0) return providerDiff;

    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

export function buildGeoHotelSearchResponse(rows = [], options = {}) {
  const deduped = dedupeRows(rows);
  const normalized = deduped
    .map((row) => normalizeGeoHotelRow(row, options))
    .filter((row) => row.hotelId && row.name);
  const sorted = sortGeoHotelRows(normalized);

  const grouped = {
    jinjiang: sorted.filter((row) => row.providerId === 'jinjiang'),
    huazhu: sorted.filter((row) => row.providerId === 'huazhu'),
  };

  return {
    location: {
      lat: toFiniteNumberOrNull(options.lat),
      lng: toFiniteNumberOrNull(options.lng),
      city: String(options.city || '').trim(),
      cityCode: String(options.cityCode || '').trim(),
      radiusKm: Number(options.radiusKm) > 0 ? Number(options.radiusKm) : 3,
    },
    sortText: '按距离从近到远排序',
    results: sorted,
    grouped,
    counts: {
      total: sorted.length,
      jinjiang: grouped.jinjiang.length,
      huazhu: grouped.huazhu.length,
    },
  };
}

export async function searchGeoHotels(lat, lng, city = '', options = {}) {
  const latNum = toFiniteNumberOrNull(lat);
  const lngNum = toFiniteNumberOrNull(lng);
  const safeRadius = Number(options.radiusKm) > 0 ? Number(options.radiusKm) : 3;
  const safeCity = String(city || '').trim();
  const safeCityCode = String(options.cityCode || '').trim();
  const providerIds = options.providerId ? [String(options.providerId).trim()] : options.providerIds;
  const providers = getActiveProviders(providerIds);
  const errors = [];
  const rows = [];

  for (const provider of providers) {
    const searchFn = typeof provider?.searchGeoHotels === 'function'
      ? provider.searchGeoHotels.bind(provider)
      : (typeof provider?.searchNearby === 'function' ? provider.searchNearby.bind(provider) : null);
    if (!searchFn) continue;

    try {
      const providerRows = await searchFn(latNum, lngNum, safeRadius, safeCity, {
        ...options,
        cityCode: safeCityCode,
      });
      if (Array.isArray(providerRows) && providerRows.length) {
        rows.push(...providerRows);
      }
    } catch (error) {
      errors.push(`[${provider.id}] ${error.message}`);
    }
  }

  return {
    ...buildGeoHotelSearchResponse(rows, {
      lat: latNum,
      lng: lngNum,
      city: safeCity,
      cityCode: safeCityCode,
      radiusKm: safeRadius,
    }),
    errors,
  };
}

export default {
  normalizeGeoHotelRow,
  sortGeoHotelRows,
  buildGeoHotelSearchResponse,
  searchGeoHotels,
};
