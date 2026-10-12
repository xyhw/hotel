import * as huazhuApi from '../../lib/huazhu-api.mjs';
import { buildStoredHotelId, normalizeProviderContext } from '../providerCatalog.mjs';
import { buildHotelDetailUrl } from '../../utils/hotel-url.mjs';
import { calculateDistance } from '../../utils/geo.mjs';

const HUAZHU_STABLE_MATCH_SCORE = 820;

function toNumberOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function trimString(value) {
  const text = String(value || '').trim();
  return text || '';
}

function dedupeRowsInOrder(rows = []) {
  const seen = new Set();
  return (rows || []).filter((row) => {
      const key = row.hotelId || row.providerHotelId || row.name;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function dedupeTextList(values = []) {
  const seen = new Set();
  const bucket = [];
  for (const value of values || []) {
    const text = trimString(value);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    bucket.push(text);
  }
  return bucket;
}

function stripBracketContent(value) {
  return trimString(value).replace(/[（(][^()（）]*[)）]/g, '').trim();
}

function stripCityPrefix(value, cityName = '') {
  const text = trimString(value);
  const safeCity = trimString(cityName).replace(/市$/, '');
  if (!text || !safeCity) return text;
  if (text.startsWith(`${safeCity}市`)) return text.slice(safeCity.length + 1).trim();
  if (text.startsWith(safeCity)) return text.slice(safeCity.length).trim();
  return text;
}

function stripHotelSuffix(value) {
  return trimString(value).replace(/(酒店式公寓|酒店公寓|大酒店|酒店)$/u, '').trim();
}

function pushUniqueText(bucket, seen, value, minLength = 2) {
  const text = trimString(value);
  if (!text || text.length < minLength || seen.has(text)) return;
  seen.add(text);
  bucket.push(text);
}

export function buildHuazhuKeywordVariants(keyword, cityName = '') {
  const raw = trimString(keyword);
  if (!raw) return [];

  const noBracket = stripBracketContent(raw);
  const noCity = stripCityPrefix(noBracket, cityName);
  const noSuffix = stripHotelSuffix(noBracket);
  const noCityNoSuffix = stripHotelSuffix(noCity);

  const bucket = [];
  const seen = new Set();
  pushUniqueText(bucket, seen, raw);
  pushUniqueText(bucket, seen, noBracket);
  pushUniqueText(bucket, seen, noCity);
  pushUniqueText(bucket, seen, noSuffix);
  pushUniqueText(bucket, seen, noCityNoSuffix);

  return bucket.slice(0, 4);
}

function normalizeComparableText(value, cityName = '') {
  return stripHotelSuffix(stripCityPrefix(stripBracketContent(value), cityName))
    .replace(/[\s·•\-_/\\,，。:：'"`~!！?？【】\[\]]+/g, '')
    .toLowerCase();
}

function buildComparableForms(value, cityName = '') {
  return buildHuazhuKeywordVariants(value, cityName)
    .map((item) => ({
      raw: trimString(item),
      normalized: normalizeComparableText(item, cityName),
    }))
    .filter((item) => item.raw && item.normalized);
}

export function getHuazhuSearchScore(row = {}, keyword = '', cityMeta = {}) {
  const queryForms = buildComparableForms(keyword, cityMeta.cityName || row.city || '');
  const nameForms = buildComparableForms(row.name || row.hotelName || '', row.city || cityMeta.cityName || '');
  if (!queryForms.length || !nameForms.length) return 0;

  let best = 0;
  for (const query of queryForms) {
    for (const name of nameForms) {
      if (query.raw === name.raw) best = Math.max(best, 1000);
      if (query.normalized === name.normalized) best = Math.max(best, 940);
      if (name.normalized.startsWith(query.normalized)) best = Math.max(best, 820);
      if (name.normalized.includes(query.normalized)) best = Math.max(best, 720);
      if (query.normalized.includes(name.normalized)) best = Math.max(best, 660);
    }
  }

  const safeCity = trimString(cityMeta.cityName).replace(/市$/, '');
  const rowCity = trimString(row.city || cityMeta.cityName).replace(/市$/, '');
  if (best > 0 && safeCity && rowCity && safeCity === rowCity) best += 20;

  const brandNormalized = normalizeComparableText(row.brand || '', '');
  const keywordNormalized = normalizeComparableText(keyword, cityMeta.cityName || '');
  if (best > 0 && brandNormalized && keywordNormalized.includes(brandNormalized)) best += 10;

  return best;
}

export function rerankHuazhuSearchRows(rows = [], keyword = '', cityMeta = {}, options = {}) {
  const deduped = dedupeRowsInOrder(rows);
  if (options.preserveOfficialOrder) return deduped;

  return deduped
    .map((row, index) => ({
      row,
      index,
      score: getHuazhuSearchScore(row, keyword, cityMeta),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    })
    .map((item) => item.row);
}

export function shouldUseHuazhuKeywordFallback(rows = [], keyword = '', cityMeta = {}, options = {}) {
  if (options.searchMode === 'prompt_nearby') {
    return (rows || []).length === 0;
  }

  const bestScore = Math.max(0, ...(rows || []).map((row) => getHuazhuSearchScore(row, keyword, cityMeta)));
  return bestScore < HUAZHU_STABLE_MATCH_SCORE;
}

function isCityLikePromptItem(item = {}) {
  const type = trimString(item.type || item.cityType || '').toLowerCase();
  const searchKey = trimString(item.searchKey || '').toLowerCase();
  const searchType = trimString(item.searchType || '').toLowerCase();
  const ignore = new Set(['city', 'cities', 'surround', 'surrounds', 'region', 'regions', 'nation', 'nations']);
  return ignore.has(type) || ignore.has(searchKey) || ignore.has(searchType);
}

function filterPromptSearchDicts(items = [], cityMeta = {}) {
  const safeCity = trimString(cityMeta.cityName).replace(/市$/, '');
  const source = Array.isArray(items) ? items : [];
  const sameCity = source.filter((item) => {
    const itemCity = trimString(item.cityName).replace(/市$/, '');
    return !itemCity || !safeCity || itemCity === safeCity;
  });

  const preferred = (sameCity.length ? sameCity : source).filter((item) => !isCityLikePromptItem(item));
  if (preferred.length) return preferred;
  return sameCity.length ? sameCity : source;
}

function isNearbyPromptDict(item = {}) {
  const key = trimString(item.key || item.searchKey).toLowerCase();
  return ['poi', 'business', 'metro', 'station', 'district', 'area'].some((token) => key.includes(token));
}

function mapSearchRow(row = {}, cityMeta = {}) {
  const providerHotelId = trimString(row.hotelId || row.id);
  const hotelId = buildStoredHotelId('huazhu', providerHotelId);

  return {
    providerId: 'huazhu',
    providerLabel: '华住',
    providerHotelId,
    hotelId,
    name: trimString(row.name || row.hotelName),
    brand: trimString(row.brandName || row.brand || row.brandLevel),
    city: trimString(row.cityName || cityMeta.cityName),
    cityCode: trimString(row.cityId || row.cityCode || cityMeta.cityId || cityMeta.cityCode),
    address: trimString(row.address),
    lat: toNumberOrNull(row.latitude || row.lat),
    lng: toNumberOrNull(row.longitude || row.lng),
    rating: toNumberOrNull(row.score || row.rating),
    price: toNumberOrNull(row.lowPrice || row.lowestPrice || row.price),
    detailUrl: buildHotelDetailUrl(hotelId, { providerId: 'huazhu', providerHotelId }),
  };
}

export const huazhuProvider = {
  id: 'huazhu',
  capabilities: ['search', 'nearby'],

  async searchHotels(keyword, city = '上海') {
    const cityMeta = await huazhuApi.resolveCityByName(city);
    const today = new Date().toISOString().split('T')[0];
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
    const safeKeyword = trimString(keyword);
    if (!safeKeyword) return [];

    let promptSearchDicts = [];
    try {
      const promptData = await huazhuApi.aggregateSearchPrompt({
        searchWord: safeKeyword,
        cityName: cityMeta.cityName || city,
        checkInDate: today,
        checkOutDate: tomorrow,
        source: '1',
      });
      const searchList = promptData?.content?.searchList || promptData?.searchList || promptData?.data?.searchList || [];
      promptSearchDicts = huazhuApi.normalizeHuazhuSearchDicts(filterPromptSearchDicts(searchList, cityMeta));
    } catch {
      promptSearchDicts = [];
    }

    const promptLabels = dedupeTextList(promptSearchDicts.map((item) => item.name));
    const primaryPromptLabel = promptLabels[0] || '';
    const promptMode = promptSearchDicts.length
      ? (isNearbyPromptDict(promptSearchDicts[0]) ? 'prompt_nearby' : 'prompt')
      : 'keyword';
    const rowsBucket = [];
    const attemptedQueries = [];
    let fallbackUsed = false;

    if (promptSearchDicts.length) {
      const promptPage = await huazhuApi.searchHotelsPage({
        keyword: safeKeyword,
        cityName: cityMeta.cityName || city,
        cityId: cityMeta.cityId || cityMeta.cityCode || '',
        checkIn: today,
        checkOut: tomorrow,
        pageSize: 20,
        pageNo: 1,
        searchDicts: promptSearchDicts,
      });

      rowsBucket.push(...(promptPage.rows || []).map((row) => mapSearchRow(row, cityMeta)).filter((row) => row.hotelId && row.name));
      attemptedQueries.push(primaryPromptLabel ? `prompt:${primaryPromptLabel}` : 'prompt');

      if (promptMode === 'prompt_nearby' && rowsBucket.length) {
        return {
          rows: rerankHuazhuSearchRows(rowsBucket, safeKeyword, cityMeta, { preserveOfficialOrder: true }).slice(0, 30),
          meta: {
            providerId: 'huazhu',
            providerLabel: '华住',
            searchMode: promptMode,
            promptName: primaryPromptLabel,
            promptLabels,
            sortText: primaryPromptLabel
              ? `已按“${primaryPromptLabel}”周边排序`
              : '按华住官方搜索结果排序',
            matchHint: primaryPromptLabel
              ? `已识别为地标/商圈词，当前展示 ${primaryPromptLabel} 附近酒店`
              : '',
          },
        };
      }
    }

    const keywordVariants = buildHuazhuKeywordVariants(safeKeyword, cityMeta.cityName || city);
    const shouldFallback = shouldUseHuazhuKeywordFallback(rowsBucket, safeKeyword, cityMeta, { searchMode: promptMode });
    const variantsToTry = shouldFallback ? keywordVariants : keywordVariants.slice(0, 1);

    for (let index = 0; index < variantsToTry.length; index += 1) {
      const variant = variantsToTry[index];
      if (!variant) continue;

      const page = await huazhuApi.searchHotelsPage({
        keyword: variant,
        cityName: cityMeta.cityName || city,
        cityId: cityMeta.cityId || cityMeta.cityCode || '',
        checkIn: today,
        checkOut: tomorrow,
        pageSize: 20,
        pageNo: 1,
        searchDicts: [],
      });

      const mappedRows = (page.rows || []).map((row) => mapSearchRow(row, cityMeta)).filter((row) => row.hotelId && row.name);
      rowsBucket.push(...mappedRows);
      attemptedQueries.push(index === 0 ? `keyword:${variant}` : `fallback:${variant}`);
      if (variant !== safeKeyword) fallbackUsed = true;

      if (index === 0 && !shouldFallback) break;
      if (!mappedRows.length) continue;
      if (Math.max(0, ...mappedRows.map((row) => getHuazhuSearchScore(row, safeKeyword, cityMeta))) >= HUAZHU_STABLE_MATCH_SCORE) {
        break;
      }
    }

    const finalRows = rerankHuazhuSearchRows(rowsBucket, safeKeyword, cityMeta).slice(0, 30);
    let finalSearchMode;
    if (promptMode === 'prompt') {
      finalSearchMode = fallbackUsed ? 'prompt_keyword' : 'prompt';
    } else {
      finalSearchMode = fallbackUsed ? 'keyword_fallback' : 'keyword';
    }

    return {
      rows: finalRows,
      meta: {
        providerId: 'huazhu',
        providerLabel: '华住',
        searchMode: finalSearchMode,
        promptName: primaryPromptLabel,
        promptLabels,
        sortText: primaryPromptLabel
          ? (fallbackUsed
              ? `已命中“${primaryPromptLabel}”，并结合酒店名兜底检索排序`
              : `已命中“${primaryPromptLabel}”，按酒店名命中度优先排序`)
          : (fallbackUsed ? '已按酒店名检索，并启用简化词兜底排序' : '已按酒店名命中度优先排序'),
        matchHint: fallbackUsed
          ? '未直接命中时，系统会自动尝试去括号、去城市前缀、去“酒店”后缀等简化词'
          : '',
        attemptedQueries,
      },
    };
  },

  async searchNearby(_lat, _lng, radiusKm = 3, city = '', options = {}) {
    const ctx = normalizeProviderContext({
      providerId: options.providerId,
      providerHotelId: options.providerHotelId,
      hotelId: options.hotelId,
    });
    if (!ctx.providerHotelId) return [];

    const cityMeta = options.cityCode
      ? { cityId: trimString(options.cityCode), cityCode: trimString(options.cityCode), cityName: trimString(city) }
      : await huazhuApi.resolveCityByName(city || '上海');

    const rows = await huazhuApi.getRecommendHotels(ctx.providerHotelId, cityMeta.cityId || cityMeta.cityCode || '');
    const maxDistanceMeters = Number(radiusKm) > 0 ? Number(radiusKm) * 1000 : Infinity;

    return (rows || [])
      .map((row) => {
        const mapped = mapSearchRow(row, cityMeta);
        const distance = huazhuApi.parseHuazhuDistanceMeters(row.distanceText || row.distance || '');
        return {
          ...mapped,
          distance,
        };
      })
      .filter((row) => row.hotelId && row.hotelId !== ctx.hotelId)
      .filter((row) => row.distance == null || row.distance <= maxDistanceMeters)
      .slice(0, 10);
  },

  async searchGeoHotels(lat, lng, radiusKm = 3, city = '', options = {}) {
    const latNum = toNumberOrNull(lat);
    const lngNum = toNumberOrNull(lng);
    if (latNum == null || lngNum == null) return [];

    const safeCity = trimString(city);
    if (!safeCity) return [];
    const cityMeta = await huazhuApi.resolveCityByName(safeCity);

    const safeCityName = trimString(cityMeta.cityName || safeCity);
    const safeCityId = trimString(cityMeta.cityId || cityMeta.cityCode);
    if (!safeCityName || !safeCityId) return [];

    const today = new Date().toISOString().split('T')[0];
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
    const maxDistanceMeters = Number(radiusKm) > 0 ? Number(radiusKm) * 1000 : Infinity;
    const pageSize = Math.max(10, Number(options.pageSize) || 20);
    const limit = Math.max(1, Number(options.limit) || 10);
    const rows = [];
    const seenHotelIds = new Set();
    let pageNo = 1;
    const maxPages = Math.ceil(200 / pageSize);

    while (rows.length < limit && pageNo <= maxPages) {
      const page = await huazhuApi.searchHotelsPage({
        keyword: '',
        cityName: safeCityName,
        cityId: safeCityId,
        checkIn: today,
        checkOut: tomorrow,
        pageSize,
        pageNo,
        searchDicts: [{
          key: 'Poi',
          value: `${latNum},${lngNum}`,
          name: trimString(options.poiName || '用户位置'),
        }],
      });
      const currentPageRows = Array.isArray(page.rows) ? page.rows : [];
      const mappedRows = currentPageRows
        .map((row) => {
          const mapped = mapSearchRow(row, cityMeta);
          const rowLat = toNumberOrNull(mapped.lat);
          const rowLng = toNumberOrNull(mapped.lng);
          const calculatedDistance = rowLat != null && rowLng != null
            ? calculateDistance(latNum, lngNum, rowLat, rowLng)
            : huazhuApi.parseHuazhuDistanceMeters(row.distanceText || row.distance || '');

          return {
            ...mapped,
            distance: calculatedDistance,
            geoSearchMode: 'poi',
          };
        })
        .filter((row) => row.hotelId && row.name)
        .filter((row) => row.distance == null || row.distance <= maxDistanceMeters)
        .filter((row) => {
          if (seenHotelIds.has(row.hotelId)) return false;
          seenHotelIds.add(row.hotelId);
          return true;
        });
      rows.push(...mappedRows);
      if (currentPageRows.length === 0) break;
      pageNo += 1;
    }

    return rows
      .sort((a, b) => Number(a.distance ?? Number.POSITIVE_INFINITY) - Number(b.distance ?? Number.POSITIVE_INFINITY))
      .slice(0, limit);
  },
};
