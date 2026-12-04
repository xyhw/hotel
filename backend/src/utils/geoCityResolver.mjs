// src/utils/geoCityResolver.mjs
// 坐标反查中国城市：基于本地城市中心点坐标库（data/chinaCitiesCoords.json，来源阿里云 DataV）
// 找最近城市。专为「用户只有经纬度、没有城市名」的 geo 搜索场景服务——
// 华住 searchGeoHotels 必须有城市名才能解析 cityId，锦江虽可不带 cityCode 但结果无城市信息。
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { calculateDistance } from './geo.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = resolve(__dirname, '../../data/chinaCitiesCoords.json');

let _cache = null;

export function loadChinaCities() {
  if (_cache) return _cache;
  try {
    const raw = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
    _cache = (Array.isArray(raw) ? raw : [])
      .filter((c) => c && c.name && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)))
      .map((c) => ({ name: String(c.name), adcode: String(c.adcode || ''), lat: Number(c.lat), lng: Number(c.lng) }));
    return _cache;
  } catch {
    return [];
  }
}

/**
 * 由坐标反查最近的中国地级市。
 * @returns {{ cityName: string, adcode: string, lat: number, lng: number, distanceMeters: number } | null}
 *   坐标非法或明显远离任何中国城市（>150km，视为境外/海岛异常）时返回 null。
 */
export function resolveCityFromCoords(lat, lng) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return null;
  // 中国大陆大致范围粗筛（含港澳台余量）
  if (latNum < 18 || latNum > 54 || lngNum < 73 || lngNum > 136) return null;

  const cities = loadChinaCities();
  if (!cities.length) return null;

  let closest = null;
  let minDistance = Infinity;
  for (const c of cities) {
    const d = calculateDistance(latNum, lngNum, c.lat, c.lng);
    if (d < minDistance) {
      minDistance = d;
      closest = c;
    }
  }
  if (!closest || minDistance > 150000) return null;
  return {
    cityName: closest.name,
    adcode: closest.adcode,
    lat: closest.lat,
    lng: closest.lng,
    distanceMeters: minDistance,
  };
}

export default { loadChinaCities, resolveCityFromCoords };
