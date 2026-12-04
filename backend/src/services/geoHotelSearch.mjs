import { getActiveProviders } from './scrapeProviders/registry.mjs';
import { getProviderLabel, normalizeProviderId } from './providerCatalog.mjs';
import { calculateDistance, formatDistance } from '../utils/geo.mjs';
import { searchNearby } from './hotelSearch.mjs';
import { resolveCityFromCoords } from '../utils/geoCityResolver.mjs';

// 竞争圈跨品牌支持的品牌集合（显式声明，不依赖 SCRAPE_SEARCH_PROVIDERS 环境变量）
const CROSS_BRAND_PROVIDER_IDS = ['jinjiang', 'huazhu'];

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

  // ③ provider-generic 收口：分组/计数按行内 providerId 动态生成，不再硬编码两品牌；
  // results 平铺保留，grouped/counts 向后兼容（仅两品牌时输出旧契约形状）。
  const grouped = {};
  for (const row of sorted) {
    const pid = String(row.providerId || '').trim();
    if (!pid) continue;
    (grouped[pid] ||= []).push(row);
  }
  const counts = { total: sorted.length };
  for (const [pid, rows] of Object.entries(grouped)) counts[pid] = rows.length;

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
    counts,
  };
}

export async function searchGeoHotels(lat, lng, city = '', options = {}) {
  const latNum = toFiniteNumberOrNull(lat);
  const lngNum = toFiniteNumberOrNull(lng);
  const safeRadius = Number(options.radiusKm) > 0 ? Number(options.radiusKm) : 3;
  let safeCity = String(city || '').trim();
  const safeCityCode = String(options.cityCode || '').trim();
  // 纯坐标反查：调用方只有经纬度没有城市名时，由坐标定位最近地级市。
  // 华住 geo 搜索强依赖城市名（resolveCityByName），缺城市时历史行为是静默返回空——反查兜住这个空态。
  if (!safeCity && !safeCityCode && latNum != null && lngNum != null) {
    const resolved = resolveCityFromCoords(latNum, lngNum);
    if (resolved) safeCity = resolved.cityName;
  }
  const providerIds = options.providerId ? [String(options.providerId).trim()] : options.providerIds;
  const providers = options.providers || getActiveProviders(providerIds);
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

/**
 * 把「本店品牌」与「其他品牌」拆开：本店品牌可走参考店驱动检索（精度最高），
 * 其他品牌必须走 geo/POI 检索（华住 searchNearby 忽略坐标且需要华住参考店，异品牌 id 无效）。
 */
export function resolveCrossBrandProviderIds(providerId = '', allIds = CROSS_BRAND_PROVIDER_IDS) {
  const ownProviderId = normalizeProviderId(providerId || '');
  return {
    ownProviderId,
    otherProviderIds: allIds.filter((id) => id !== ownProviderId),
  };
}

/**
 * 竞争圈候选专用：跨品牌检索附近酒店。
 * - 本店品牌：searchNearby（参考店驱动；华住靠它定位本店推荐源，不依赖城市信息）
 * - 其他品牌：searchGeoHotels（geo/POI 驱动，无需参考店）
 * 显式传 providerIds，不读 SCRAPE_SEARCH_PROVIDERS，保证跨品牌不受环境配置影响。
 */
export async function searchNearbyCrossBrand(ctx = {}, deps = {}) {
  const searchNearbyFn = deps.searchNearby || searchNearby;
  const searchGeoHotelsFn = deps.searchGeoHotels || searchGeoHotels;
  const latNum = toFiniteNumberOrNull(ctx.lat);
  const lngNum = toFiniteNumberOrNull(ctx.lng);
  if (latNum == null || lngNum == null) return [];

  const radiusKm = Number(ctx.radiusKm) > 0 ? Number(ctx.radiusKm) : 10;
  const city = String(ctx.city || '').trim();
  const cityCode = String(ctx.cityCode || '').trim();
  const { ownProviderId } = resolveCrossBrandProviderIds(ctx.providerId || '');
  const geoProviderIds = CROSS_BRAND_PROVIDER_IDS;

  // 参考店检索补充本店品牌结果；geo 检索始终覆盖锦江与华住，避免同品牌 POI 只取推荐前三家。
  // ②-d：本店为携程时 own 路直接跳过——竞争圈候选只来自锦江/华住（geo 路恒覆盖），零携程增量。
  const ownSearch = ownProviderId === 'ctrip'
    ? Promise.resolve({ ok: true, rows: [] })
    : Promise.resolve()
      .then(() => searchNearbyFn(latNum, lngNum, radiusKm, city, {
        providerId: ownProviderId,
        providerHotelId: String(ctx.providerHotelId || '').trim(),
        hotelId: String(ctx.hotelId || '').trim(),
        cityCode,
      }))
      .then((rows) => ({ ok: true, rows: Array.isArray(rows) ? rows : [] }))
      .catch((error) => ({ ok: false, rows: [], error }));

  const geoSearch = Promise.resolve()
    .then(() => searchGeoHotelsFn(latNum, lngNum, city, {
      cityCode,
      radiusKm,
      providerIds: geoProviderIds,
    }))
    .then((res) => {
      const rows = Array.isArray(res?.results) ? res.results : [];
      if (Array.isArray(res?.errors) && res.errors.length && rows.length === 0) {
        throw new Error(res.errors.join('; '));
      }
      return { ok: true, rows };
    })
    .catch((error) => ({ ok: false, rows: [], error }));

  const [ownResult, geoResult] = await Promise.all([ownSearch, geoSearch]);
  if (!ownResult.ok && !geoResult.ok) {
    const error = new Error('所有酒店 provider 搜索均失败');
    error.cause = { own: ownResult.error, geo: geoResult.error };
    throw error;
  }

  // ②-4：合并结果统一半径过滤——provider 层各自过滤后，合并层再按同口径兑底裁一次
  //（geo 路 normalize 出的计算距离可纠正 provider 侧 distance=null 但坐标超范围的行）；
  // distance 不可知（null）保留（设计口径：锦江城市级候选 distance null 保留）。
  const maxDistanceMeters = radiusKm * 1000;
  return dedupeRows([...ownResult.rows, ...geoResult.rows]).filter((row) => {
    const distance = toFiniteNumberOrNull(row?.distance ?? row?.dis ?? null);
    return distance == null || distance <= maxDistanceMeters;
  });
}

export default {
  normalizeGeoHotelRow,
  sortGeoHotelRows,
  buildGeoHotelSearchResponse,
  searchGeoHotels,
  resolveCrossBrandProviderIds,
  searchNearbyCrossBrand,
};
