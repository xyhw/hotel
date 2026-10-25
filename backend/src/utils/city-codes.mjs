// src/utils/city-codes.mjs
// 城市代码管理 — 从锦江官网抓取全量城市代码并本地缓存
//
// 策略：
// 1. 优先读本地缓存 (data/city-codes.json)
// 2. 缓存不存在或过期(>7天) → 从官网抓取并更新缓存
// 3. 精确匹配 → 模糊匹配(包含关系) → null
//
// 缓存格式: { updatedAt: ISO, cities: { "城市名": "AR代码", ... } }

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { logger } from './logger.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_PATH = resolve(__dirname, '../../data/city-codes.json');
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 天

// 内存缓存（进程内复用）
let _memCache = null;

/**
 * 从本地缓存加载城市代码
 * @returns {{ updatedAt: string, cities: Record<string,string> } | null}
 */
function loadCache() {
  try {
    if (!existsSync(CACHE_PATH)) return null;
    const raw = JSON.parse(readFileSync(CACHE_PATH, 'utf8'));
    if (!raw?.cities || typeof raw.cities !== 'object') return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * 保存城市代码到本地缓存
 */
function saveCache(cities) {
  try {
    const dir = dirname(CACHE_PATH);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const data = { updatedAt: new Date().toISOString(), cities };
    writeFileSync(CACHE_PATH, JSON.stringify(data, null, 2), 'utf8');
    logger.info(`城市代码缓存已更新: ${Object.keys(cities).length} 个城市`);
  } catch (e) {
    logger.warn(`缓存写入失败: ${e.message}`);
  }
}

/**
 * 判断缓存是否过期
 */
function isCacheExpired(cache) {
  if (!cache?.updatedAt) return true;
  const age = Date.now() - new Date(cache.updatedAt).getTime();
  return age > CACHE_MAX_AGE_MS;
}

/**
 * 从锦江官网 API 抓取全量城市代码（纯 HTTP，无需浏览器）
 * @returns {Record<string,string>|null} 城市名→代码映射
 */
export async function fetchCityCodesFromWeb() {
  logger.info('从锦江 API 抓取城市代码...');

  try {
    const res = await fetch('https://hotel.bestwehotel.com/api/hotel/queryAllCites', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Origin': 'https://hotel.bestwehotel.com',
        'Referer': 'https://hotel.bestwehotel.com/HotelSearch/',
      },
      body: JSON.stringify({ channelCode: 'CA00046' }),
    });

    if (!res.ok) {
      logger.warn(`API 返回 ${res.status}`);
      return null;
    }

    const data = await res.json();
    const otaCitys = data?.data?.otaCitys || [];

    if (otaCitys.length < 100) {
      logger.warn(`城市数据异常: 只有 ${otaCitys.length} 个`);
      return null;
    }

    const cityMap = {};
    for (const c of otaCitys) {
      if (c.cityName && c.cityCode) {
        cityMap[c.cityName] = c.cityCode;
      }
    }

    logger.success(`抓取到 ${Object.keys(cityMap).length} 个城市代码`);
    return cityMap;
  } catch (e) {
    logger.error(`抓取城市代码失败: ${e.message}`);
    return null;
  }
}

/**
 * 获取城市代码映射（带缓存）
 * @param {object} [opts]
 * @param {boolean} [opts.forceRefresh] - 强制刷新缓存
 * @returns {Promise<Record<string,string>>} 城市名→代码映射
 */
export async function getCityCodes(opts = {}) {
  // 1. 内存缓存
  if (_memCache && !opts.forceRefresh) {
    return _memCache;
  }

  // 2. 文件缓存
  const cache = loadCache();
  if (cache && !isCacheExpired(cache) && !opts.forceRefresh) {
    _memCache = cache.cities;
    logger.info(`从缓存加载城市代码: ${Object.keys(cache.cities).length} 个城市 (${cache.updatedAt})`);
    return cache.cities;
  }

  // 3. 从 API 抓取
  const cities = await fetchCityCodesFromWeb();
  if (cities) {
    saveCache(cities);
    _memCache = cities;
    return cities;
  }

  // 4. 缓存过期但抓取失败 → 用旧缓存兜底
  if (cache?.cities) {
    logger.warn('API 抓取失败，使用过期缓存兜底');
    _memCache = cache.cities;
    return cache.cities;
  }

  // 5. 完全没缓存也抓取失败 → 返回空
  logger.error('无法获取城市代码：无缓存且官网不可用');
  return {};
}

/**
 * 查找城市代码
 * @param {string} cityName - 城市名
 * @param {Record<string,string>} [cityCodes] - 可选的城市代码映射（不传则自动加载）
 * @returns {Promise<{ code: string|null, matchedCity: string|null, matchType: 'exact'|'fuzzy'|null }>}
 */
export async function findCityCode(cityName, cityCodes = null) {
  const codes = cityCodes || await getCityCodes();

  // 精确匹配
  if (codes[cityName]) {
    return { code: codes[cityName], matchedCity: cityName, matchType: 'exact' };
  }

  // 模糊匹配：输入包含城市名 或 城市名包含输入
  const allNames = Object.keys(codes);

  // 先找输入是否包含某个城市名（如"邯郸市" 包含 "邯郸"）
  for (const name of allNames) {
    if (cityName.includes(name)) {
      return { code: codes[name], matchedCity: name, matchType: 'fuzzy' };
    }
  }

  // 再找城市名是否包含输入（如输入"邯" 被 "邯郸" 包含）
  // 只在输入>=2字时才做，避免单字误匹配
  if (cityName.length >= 2) {
    for (const name of allNames) {
      if (name.includes(cityName)) {
        return { code: codes[name], matchedCity: name, matchType: 'fuzzy' };
      }
    }
  }

  return { code: null, matchedCity: null, matchType: null };
}

/**
 * 获取所有城市名列表（用于 input-parser 的城市提取）
 * 同步版本，只从缓存读取
 */
export function getCityNamesSync() {
  if (_memCache) return Object.keys(_memCache);
  const cache = loadCache();
  if (cache?.cities) {
    _memCache = cache.cities;
    return Object.keys(cache.cities);
  }
  return [];
}

/**
 * 手动刷新城市代码缓存
 */
export async function refreshCityCodes() {
  return getCityCodes({ forceRefresh: true });
}

/**
 * ②-a 加监控兜底：按城市名解析锦江 AR 码（联想/详情行未带 cityCode 时用）。
 * 失败静默：查不到或查表异常 → 返回 ''，绝不阻断加监控主流程。
 * @param {string} cityName - 城市名
 * @param {object} [deps] - { cityCodes?: Record<string,string> } 注入映射则纯查表（测试/离线），不注入则走缓存/官网
 * @returns {Promise<string>} AR 码或 ''
 */
export async function resolveCityCodeSafe(cityName, deps = {}) {
  const city = String(cityName ?? '').trim();
  if (!city) return '';
  try {
    const { code } = await findCityCode(city, deps.cityCodes ?? null);
    return String(code || '').trim();
  } catch {
    return '';
  }
}
