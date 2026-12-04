// src/aibot/nearbyHotels.mjs
// 「附近门店」：把坐标附近的华住 + 锦江门店整理成单聊回执。
//
// 用户口径（2026-11-03 拍板）：
//   两个集团各取最多 10 家 → 合并 → 按距离由近及远；某集团不足 10 家就输出实际能查到的全部。
// 设计约束：
//   - 携程不进候选（与竞争圈 CROSS_BRAND_PROVIDER_IDS 同口径：附近门店只做华住/锦江两集团）。
//   - distance 缺失的行不丢弃，排到最后（锦江城市级候选可能无坐标）。
//   - 分区渲染按集团，组内按距离；不补占位行。

import { calculateDistance, formatDistance } from '../utils/geo.mjs';
import { aggregateSearchPrompt as defaultAggregateSearchPrompt } from '../lib/huazhu-api.mjs';

export const NEARBY_PER_PROVIDER_LIMIT = 10;

// 「附近」触发词（与 catalog.mjs nearby.aliases 同步；含「的」变体）
const NEARBY_TRIGGER_RE = /^(附近的酒店|附近门店|附近酒店|附近)\s*/;

// 附近门店只服务这两个集团（携程走店铺搜索，不做地理候选）
export const NEARBY_PROVIDER_IDS = ['huazhu', 'jinjiang'];

const PROVIDER_LABEL = { huazhu: '华住', jinjiang: '锦江' };
const PROVIDER_ORDER = ['huazhu', 'jinjiang'];

function distanceOf(row) {
  const raw = row?.distance;
  // 显式判空：Number(null) === 0 会把「距离未知」误判成「距离 0」排到最前
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function compareByDistance(a, b) {
  const da = distanceOf(a);
  const db = distanceOf(b);
  if (da === null && db === null) return String(a.name || '').localeCompare(String(b.name || ''));
  if (da === null) return 1;
  if (db === null) return -1;
  return da - db;
}

/**
 * 从「附近 ...」文本里抽坐标：支持
 *   「附近 34.759,113.890」「附近 34.759 113.890 郑州绿博大道」「附近 34.759,113.890 郑州」
 * 抽不到返回 null（此时给用户发位置的引导）。
 * @returns {{ lat: number, lng: number, hint: string } | null}
 */
export function parseNearbyCoords(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  // 允许逗号/空格/中文顿号分隔；先归一成空格
  const normalized = raw.replace(/[，,、]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = normalized.match(/(-?\d{1,3}(?:\.\d+)?)\s+(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // 粗筛：中国范围（与 geoCityResolver / locationMessage 同口径）
  if (lat < 3 || lat > 54 || lng < 73 || lng > 136) return null;
  const hint = normalized.replace(m[0], '').replace(/^附近\s*/, '').trim();
  return { lat, lng, hint };
}

/**
 * 从「附近 ...」文本里提取店名锚点（不含坐标时）。
 *   「附近 汉庭万科广场」「附近的酒店 全季绿博大道」→ { anchor: '汉庭万科广场' }
 * 纯「附近」或纯坐标句 → null（坐标路由优先，锚点路由不抢）。
 * @returns {{ anchor: string } | null}
 */
export function parseNearbyAnchor(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const stripped = raw.replace(NEARBY_TRIGGER_RE, '').trim();
  if (!stripped) return null;
  // 纯坐标句交给 parseNearbyCoords（含「附近 坐标 名称」形态），锚点路由不接管
  if (/^(-?\d{1,3}(?:\.\d+)?)[，,、\s]+(-?\d{1,3}(?:\.\d+)?)/.test(stripped)) return null;
  // 过长的输入不像店名（防把整句话当锚点去搜索）
  const anchor = stripped.replace(/\s+/g, ' ').trim();
  if (anchor.length > 30) return null;
  return { anchor };
}

/**
 * 华住店名 → 官方坐标（aggregateSearchPrompt 的 Hotel 候选直接带高德经纬度）。
 * 实测：命中店名前缀即返回单家 Hotel 最佳匹配；POI/城市类候选（searchType !== 'Hotel'）过滤掉。
 * 搜索异常吞掉返回 null，不影响主流程。
 * @returns {Promise<{ lat, lng, name, providerHotelId } | null>}
 */
export async function resolveHuazhuAnchorKeyword(anchorWord, options = {}) {
  const word = String(anchorWord || '').trim();
  if (!word) return null;
  const aggregateSearchPrompt = options.aggregateSearchPrompt || defaultAggregateSearchPrompt;
  try {
    const res = await aggregateSearchPrompt({
      searchWord: word,
      cityName: String(options.cityName || '').replace(/市$/, '') || '上海',
    });
    const content = res?.content ?? res?.data ?? res ?? {};
    const list = Array.isArray(content.searchList) ? content.searchList : [];
    const hotel = list.find((item) => item?.searchType === 'Hotel' && item?.code);
    const lat = Number(hotel?.location?.lat);
    const lng = Number(hotel?.location?.lon);
    if (!hotel || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      lat,
      lng,
      name: String(hotel.displayName || hotel.name || ''),
      providerHotelId: String(hotel.code),
    };
  } catch {
    return null;
  }
}

/**
 * 自有坐标库兑底合并：华住 Poi geo 搜索是「坐标→吸附最近商圈→商圈前 10 家」，
 * 位置落在无商圈覆盖的区域（如郑州绿博大道方特一带）时，自家 0 米的店也会缺席。
 * 把平台已采集的坐标行（MonitorList）与 API 结果合并：
 *   - 按 hotelId 去重（API 结果优先保留）
 *   - 重算距离（origin → 自有行坐标），超出 radiusKm 剔除
 *   - 仅限华住/锦江且带坐标；结果带 source: 'own' 标记
 */
export function mergeOwnCoordinateRows(apiRows = [], ownRows = [], origin = {}, options = {}) {
  const latNum = Number(origin?.lat);
  const lngNum = Number(origin?.lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return [...(apiRows || [])];
  const radiusKm = Number(options.radiusKm) > 0 ? Number(options.radiusKm) : 10;
  const maxMeters = radiusKm * 1000;
  const seen = new Set((apiRows || []).map((r) => String(r?.hotelId || r?.name || '')));
  const out = [...(apiRows || [])];
  for (const row of ownRows || []) {
    const pid = String(row?.providerId || '').trim();
    if (!NEARBY_PROVIDER_IDS.includes(pid)) continue;
    const rowLat = Number(row?.lat);
    const rowLng = Number(row?.lng);
    if (!Number.isFinite(rowLat) || !Number.isFinite(rowLng)) continue;
    const key = String(row?.hotelId || row?.name || '');
    if (!key || seen.has(key)) continue;
    const distance = calculateDistance(latNum, lngNum, rowLat, rowLng);
    if (distance > maxMeters) continue;
    seen.add(key);
    out.push({ ...row, distance, source: 'own' });
  }
  return out;
}

/**
 * GeoHotelCache 缓存行与 API 行的合并（「查询即积累」召回层）。
 * 与 mergeOwnCoordinateRows 同构，但：
 *   - 去重键用 hotelId 且缺失时用 providerHotelId 拼（缓存行 hotelId 由存储层保证）
 *   - 来源标记 source: 'geo-cache'
 */
export function mergeGeoCacheRows(apiRows = [], cacheRows = [], origin = {}, options = {}) {
  const latNum = Number(origin?.lat);
  const lngNum = Number(origin?.lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return [...(apiRows || [])];
  const radiusKm = Number(options.radiusKm) > 0 ? Number(options.radiusKm) : 10;
  const maxMeters = radiusKm * 1000;
  const seen = new Set((apiRows || []).map((r) => String(r?.hotelId || r?.name || '')));
  const out = [...(apiRows || [])];
  for (const row of cacheRows || []) {
    const pid = String(row?.providerId || '').trim();
    if (!NEARBY_PROVIDER_IDS.includes(pid)) continue;
    const rowLat = Number(row?.lat);
    const rowLng = Number(row?.lng);
    if (row?.lat == null || row?.lng == null || !Number.isFinite(rowLat) || !Number.isFinite(rowLng)) continue;
    const key = String(row?.hotelId || `${pid}:${row?.providerHotelId || ''}` || row?.name || '');
    if (!key || seen.has(key)) continue;
    const distance = calculateDistance(latNum, lngNum, rowLat, rowLng);
    if (distance > maxMeters) continue;
    seen.add(key);
    out.push({ ...row, distance, source: 'geo-cache' });
  }
  return out;
}

/**
 * 每个集团各取最近 N 家，合并后按距离由近及远排序。
 * @param {Array} rows 已合并的候选（可含其他集团，会被过滤）
 * @param {number} perProviderLimit
 */
export function pickTopPerProvider(rows = [], perProviderLimit = NEARBY_PER_PROVIDER_LIMIT) {
  const out = [];
  for (const providerId of NEARBY_PROVIDER_IDS) {
    const bucket = (rows || [])
      .filter((row) => String(row?.providerId || '').trim() === providerId)
      .sort(compareByDistance)
      .slice(0, perProviderLimit);
    out.push(...bucket);
  }
  return out.sort(compareByDistance);
}

/**
 * 渲染「附近门店」回执。
 * @param {{ ok: boolean, city?: string, origin?: {lat:number,lng:number}, rows?: Array, error?: string }} result
 */
export function buildNearbyHotelsReply(result = {}) {
  // 锚点查询时优先展示店名（比裸坐标可读），否则退回坐标
  const originLabel = result?.originName
    ? String(result.originName)
    : (result?.origin?.lat != null && result?.origin?.lng != null
      ? `${Number(result.origin.lat).toFixed(4)}, ${Number(result.origin.lng).toFixed(4)}`
      : '');
  const cityPart = result?.city ? `【${result.city}】` : '';

  if (result?.error === 'invalid_location') {
    return '📍 没能识别这个位置，请重新发送位置，或直接发送「附近 城市名」试试。';
  }

  const rows = Array.isArray(result?.rows) ? result.rows : [];
  if (!rows.length) {
    return [
      `📍 附近门店${cityPart}${originLabel ? `（${originLabel}）` : ''}`,
      '',
      '这一带暂时没有查到华住或锦江的门店。',
      '💡 换个更靠近市区的点试试，或发送「添加酒店 品牌 关键词」按店名搜索。',
    ].join('\n');
  }

  const grouped = new Map();
  for (const row of rows) {
    const pid = String(row.providerId || '').trim();
    if (!grouped.has(pid)) grouped.set(pid, []);
    grouped.get(pid).push(row);
  }

  const lines = [
    `📍 **附近门店${cityPart}**${originLabel ? `（${originLabel} 为原点）` : ''}`,
    '按距离由近及远 · 华住/锦江各最多 10 家',
    '',
  ];

  const orderedPids = [
    ...PROVIDER_ORDER.filter((pid) => grouped.has(pid)),
    ...[...grouped.keys()].filter((pid) => !PROVIDER_ORDER.includes(pid)),
  ];

  for (const pid of orderedPids) {
    const bucket = grouped.get(pid).sort(compareByDistance);
    const label = PROVIDER_LABEL[pid] || pid;
    lines.push(`**${label}（${bucket.length} 家）**`);
    bucket.forEach((row, i) => {
      const d = distanceOf(row);
      const distText = d === null ? ' ｜ 距离未知' : ` ｜ ${formatDistance(Math.round(d))}`;
      const brand = row.brand && !String(row.name || '').includes(row.brand) ? ` · ${row.brand}` : '';
      const price = Number.isFinite(Number(row.price)) && Number(row.price) > 0 ? ` ｜ ¥${Math.round(Number(row.price))}起` : '';
      lines.push(`${i + 1}. ${row.name || row.hotelId}${brand}${distText}${price}`);
    });
    lines.push('');
  }

  lines.push('💡 想把某家加入竞争圈：发送「添加竞对 品牌词」，或到 App「竞争圈」圈选。');
  return lines.join('\n').trim();
}

export default { pickTopPerProvider, buildNearbyHotelsReply, parseNearbyCoords, mergeOwnCoordinateRows, NEARBY_PER_PROVIDER_LIMIT };
