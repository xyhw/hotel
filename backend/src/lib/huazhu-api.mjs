import axios from 'axios';
import { randomUUID } from 'node:crypto';

const BASE_URL = 'https://hweb-hotel.huazhu.com';
const DEFAULT_TIMEOUT_MS = Math.max(5_000, Number(process.env.HUAZHU_API_TIMEOUT_MS || 15_000));
export const HUAZHU_ROOM_INFO_PATHS = [
  '/v2/hotels/hotelDetail/getRoomInfo',
  '/hotels/hotelDetail/getRoomInfo',
];

function buildHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.38(0x1800262f) NetType/WIFI Language/zh_CN',
    'Frontend-Sparams': `,,,${randomUUID()},,`,
    abInfo: JSON.stringify({ serviceVersion: 'v4' }),
    ...extra,
  };
}

function unwrapContent(data) {
  return data?.content ?? data?.data ?? data ?? {};
}

function trimString(value) {
  const text = String(value || '').trim();
  return text || '';
}

function numericOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function scanCityCandidates(input, target, bucket, seen, depth = 0) {
  if (!input || depth > 4) return;

  if (Array.isArray(input)) {
    for (const item of input) scanCityCandidates(item, target, bucket, seen, depth + 1);
    return;
  }

  if (typeof input !== 'object') return;
  if (seen.has(input)) return;
  seen.add(input);

  const cityName = trimString(
    input.cityName ||
    input.name ||
    input.city ||
    input.label ||
    input.displayName
  );
  const cityId = trimString(
    input.cityId ||
    input.cityID ||
    input.adcode ||
    input.id ||
    input.code ||
    input.cityCode ||
    input.citycode
  );
  const cityCode = trimString(input.cityCode || input.citycode || input.code || input.cityId || input.cityID || input.adcode);

  if (cityName || cityId || cityCode) {
    const normalized = cityName.replace(/市$/, '');
    const expected = String(target || '').trim().replace(/市$/, '');
    const matched = expected && normalized ? normalized.includes(expected) || expected.includes(normalized) : false;

    bucket.push({
      cityId,
      cityCode,
      cityName: cityName || String(target || '').trim(),
      matched,
    });
  }

  for (const value of Object.values(input)) {
    scanCityCandidates(value, target, bucket, seen, depth + 1);
  }
}

function normalizeCityMeta(candidate = {}, fallbackName = '') {
  const safeCityName = trimString(fallbackName).replace(/市$/, '') || trimString(candidate.cityName || '').replace(/市$/, '');
  return {
    cityId: trimString(candidate.cityId || candidate.cityCode),
    cityCode: trimString(candidate.cityCode || candidate.cityId),
    cityName: safeCityName,
  };
}

function parseHotelRows(raw = {}) {
  const content = unwrapContent(raw);
  const rows = content?.hotels || content?.hotelList || content?.list || [];
  return Array.isArray(rows) ? rows : [];
}

export function normalizeHuazhuSearchDicts(input = []) {
  const items = Array.isArray(input) ? input : [input];
  const seen = new Set();
  const bucket = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;

    const key = trimString(item.key || item.searchKey);
    const value = trimString(item.value || item.searchValue);
    const name = trimString(item.name || item.displayName || item.keywordName);
    if (!key || !value) continue;

    const dedupeKey = `${key}::${value}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    bucket.push({ key, value, name });
  }

  return bucket;
}

export async function aggregateSearchPrompt({
  searchWord,
  cityName = '上海',
  checkInDate,
  checkOutDate,
  source = '1',
  groupValue = '',
}) {
  const safeCity = trimString(cityName).replace(/市$/, '');
  return getJson('/hotels/search/aggregateSearchPrompt', {
    cityName: safeCity,
    searchWord: trimString(searchWord),
    source,
    checkInDate,
    checkOutDate,
    groupValue,
  });
}

export async function searchHotelsPage({
  keyword,
  cityName = '上海',
  cityId = '',
  checkIn,
  checkOut,
  pageSize = 20,
  pageNo = 1,
  searchDicts = [],
}) {
  const requestId = randomUUID();
  const normalizedSearchDicts = normalizeHuazhuSearchDicts(searchDicts);
  const data = await postJson('/hotels/hotel/getHotelList', {
    cityId: cityId || '',
    cityName: trimString(cityName).replace(/市$/, ''),
    checkIn,
    checkOut,
    keyword: normalizedSearchDicts.length ? '' : trimString(keyword),
    pageSize,
    pageNo,
    SortBy: 0,
    latitude: '',
    longitude: '',
    channelCode: '',
    searchDicts: normalizedSearchDicts,
    searchKeywordList: [],
    hotelIdList: '',
    areaCode: '',
    userOptimization: '',
    filterHuaZhu: '',
    facilityList: '',
    preCodes: '',
    hotelStyle: '',
    distance: '',
    priceRange: '',
  }, {
    headers: {
      ssid: requestId,
      did: requestId,
    },
  });

  return {
    rows: parseHotelRows(data),
    totalCount: Number(data?.content?.totalCount || 0) || 0,
  };
}

export function parseHuazhuDistanceMeters(value) {
  const text = trimString(value);
  if (!text) return null;

  const kmMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*km/i);
  if (kmMatch) return Math.round(Number(kmMatch[1]) * 1000);

  const meterMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*m/i);
  if (meterMatch) return Math.round(Number(meterMatch[1]));

  const cnKmMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*公里/);
  if (cnKmMatch) return Math.round(Number(cnKmMatch[1]) * 1000);

  const cnMeterMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*米/);
  if (cnMeterMatch) return Math.round(Number(cnMeterMatch[1]));

  return numericOrNull(text);
}

async function postJson(path, payload, extra = {}) {
  const res = await axios.post(`${BASE_URL}${path}`, payload, {
    timeout: DEFAULT_TIMEOUT_MS,
    headers: buildHeaders(extra.headers || {}),
  });
  return res.data || {};
}

async function getJson(path, params, extra = {}) {
  const res = await axios.get(`${BASE_URL}${path}`, {
    timeout: DEFAULT_TIMEOUT_MS,
    params,
    headers: buildHeaders(extra.headers || {}),
  });
  return res.data || {};
}

export async function searchHotels({ keyword, cityName = '上海', cityId = '', checkIn, checkOut, pageSize = 20, pageNo = 1 }) {
  const data = await searchHotelsPage({ keyword, cityName, cityId, checkIn, checkOut, pageSize, pageNo });
  return data.rows;
}

export async function getHotelBasicInfo(hotelId, checkIn, checkOut) {
  const data = await postJson('/v2/hotels/hotelDetail/hotelBasicInfo', {
    hotelId,
    checkIn,
    checkOut,
  });
  return unwrapContent(data);
}

function buildRoomInfoPayload(hotelId, checkIn, checkOut) {
  return {
    hotelId,
    checkIn,
    checkOut,
    roomCount: 1,
    guestPerRoom: 1,
    channelCode: 'WX',
    memberLevel: '',
    corpCode: '',
    rateCodeList: [],
  };
}

export async function getRoomInfoByPath(hotelId, checkIn, checkOut, path = HUAZHU_ROOM_INFO_PATHS[0]) {
  const payload = buildRoomInfoPayload(hotelId, checkIn, checkOut);
  const data = await postJson(path, payload);
  const content = unwrapContent(data);
  const rooms = Array.isArray(content?.rooms) ? content.rooms : [];
  return {
    rooms,
    path,
    routeUsed: path === HUAZHU_ROOM_INFO_PATHS[0] ? 'HUAZHU_V2' : 'HUAZHU_LEGACY',
  };
}

export async function getRecommendHotels(hotelId, cityId = '') {
  const data = await getJson('/hotels/hotelDetail/getRecommendHotelV2', {
    hotelId,
    cityId,
    source: 'detail',
  });
  const content = unwrapContent(data);
  return Array.isArray(content?.recommendedHotels) ? content.recommendedHotels : [];
}

export async function getHotelImage(hotelId) {
  const data = await postJson('/v2/hotels/hotelDetail/getHotelImage', {
    hotelId,
  });
  return unwrapContent(data);
}

export async function getMergeDetail(hotelId, checkIn, checkOut) {
  const data = await postJson('/v2/hotels/hotelDetail/getMergeDetail', {
    hotelId,
    checkIn,
    checkOut,
  });
  return unwrapContent(data);
}

export async function getGeoInfoByCityName(cityName) {
  const safeCity = trimString(cityName || '上海');
  return getJson('/hotels/city/getGeoInfoByCityName', {
    cityName: safeCity,
    name: safeCity,
    keyword: safeCity,
  });
}

export async function resolveCityByName(cityName = '上海') {
  const safeCity = trimString(cityName || '上海');
  try {
    const data = await getGeoInfoByCityName(safeCity);
    const candidates = [];
    scanCityCandidates(data, safeCity, candidates, new WeakSet());

    const matched = candidates.find((item) => item.matched && item.cityId) || candidates.find((item) => item.cityId) || candidates[0];
    return normalizeCityMeta(matched, safeCity);
  } catch {
    return normalizeCityMeta({}, safeCity);
  }
}
