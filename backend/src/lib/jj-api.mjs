// src/core/jj-api.mjs
// 锦江酒店 REST API 客户端 — 纯 HTTP 请求，无需浏览器
//
// 优化版本：
//   - 错误分类（ApiError）
//   - 速率限制器（RateLimiter）
//   - 智能重试（指数退避）
//   - 签名配置化

import { createHash } from 'crypto';
import { logger } from './logger.mjs';
import { getNextUserAgent } from './user-agent.mjs';
import { sleep } from './helpers.mjs';

const BASE_URL = 'https://hotel.bestwehotel.com';
const CHANNEL_CODE = 'CA00046';

// 签名配置（支持环境变量）
const SIGN_CONFIG = {
  appId: process.env.FIZZ_APPID || 'fe-pc',
  signKey: process.env.FIZZ_SIGN_KEY || '5eabae7ba9c8406ab54d8ff596018a8f',
  version: '1.0'
};

// 需要 fizz 签名的 API 路径
const SIGNED_APIS = new Set([
  '/api/hotel/queryRoomRateList',
  '/api/order/bookingOrder',
  '/api/order/queryOrderList',
  '/api/order/v2/queryOrderList',
]);

/**
 * API 错误分类
 */
export class ApiError extends Error {
  constructor(message, code, type) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.type = type; // 'NETWORK' | 'AUTH' | 'RATE_LIMIT' | 'BUSINESS'
  }
}

/**
 * 速率限制器（令牌桶算法）
 */
class RateLimiter {
  constructor(maxPerSecond = 2) {
    this.tokens = maxPerSecond;
    this.max = maxPerSecond;
    this.lastRefill = Date.now();
  }
  
  async acquire() {
    while (this.tokens < 1) {
      await sleep(100);
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 1000;
      this.tokens = Math.min(this.max, this.tokens + elapsed * this.max);
      this.lastRefill = now;
    }
    this.tokens--;
  }
}

// 全局速率限制器
const rateLimiter = new RateLimiter(2);

/**
 * 生成 fizz 签名 headers
 */
function makeFizzHeaders() {
  const ts = String(Date.now());
  const sign = createHash('md5')
    .update(`${SIGN_CONFIG.appId}_${ts}_${SIGN_CONFIG.signKey}`)
    .digest('hex');
  return {
    'fizz-appid': SIGN_CONFIG.appId,
    'fizz-sign': sign,
    'fizz-ts': ts,
  };
}

/**
 * 智能重试（指数退避）
 */
async function fetchWithRetry(url, options, maxRetries = 3) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      
      // 错误分类
      if (res.status === 429) {
        throw new ApiError('Rate limit exceeded', 429, 'RATE_LIMIT');
      }
      if (res.status === 403) {
        throw new ApiError('Authentication failed', 403, 'AUTH');
      }
      if (!res.ok) {
        throw new ApiError(`HTTP ${res.status}`, res.status, 'NETWORK');
      }
      
      return res;
    } catch (e) {
      // 最后一次尝试，直接抛出
      if (attempt === maxRetries - 1) throw e;
      
      // 速率限制错误，等待更长时间
      const baseDelay = e.type === 'RATE_LIMIT' ? 5000 : 1000;
      const delay = baseDelay * Math.pow(2, attempt); // 指数退避
      
      logger.warn(`请求失败 (${attempt + 1}/${maxRetries}): ${e.message}，${delay}ms 后重试`);
      await sleep(delay);
    }
  }
}

/**
 * 通用请求方法（集成速率限制 + 重试）
 */
async function apiPost(path, body, opts = {}) {
  // 速率限制
  await rateLimiter.acquire();
  
  const url = `${BASE_URL}${path}`;
  const needSign = SIGNED_APIS.has(path);

  const headers = {
    'Content-Type': 'application/json;charset=UTF-8',
    'Accept': 'application/json, text/plain, */*',
    'User-Agent': getNextUserAgent(),
    'Origin': BASE_URL,
    'Referer': opts.referer || `${BASE_URL}/HotelSearch/`,
    ...(needSign ? makeFizzHeaders() : {}),
  };

  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: opts.signal,
  }, opts.maxRetries || 3);

  const data = await res.json();

  // fizz 网关错误
  if (data.msgCode === 403) {
    throw new ApiError(`签名被拒: ${data.message}`, 403, 'AUTH');
  }

  if (data.success === false) {
    throw new ApiError(data.message || data.msg || 'unknown', data.code || 500, 'BUSINESS');
  }

  return data.data;
}

/**
 * 搜索酒店
 */
export async function searchHotels(cityCode, keyword, checkIn, checkOut, opts = {}) {
  const mapHotel = (h) => ({
    id: String(h.hotelId || ''),
    name: String(h.hotelName || ''),
    fullName: String(h.hotelName || ''),
    address: String(h.hotelAddress || ''),
    brandCode: String(h.hotelBrand || ''),
    score: Number(h.hotelScore || 0),
    lowestPrice: Number(h.hotelLowPrice || 0),
  });

  const data = await apiPost('/api/hotel/searchHotels', {
    cityCode,
    keyword: keyword || '',
    checkInDate: checkIn,
    checkOutDate: checkOut,
    pageNo: 1,
    pageSize: 10,
    channelCode: CHANNEL_CODE,
  });

  const hotels = (data.hotels || []).map(mapHotel);
  const total = data.pagination?.totalRecords || hotels.length;

  // 去重
  const seen = new Set();
  const unique = hotels.filter(h => {
    if (!h.id || seen.has(h.id)) return false;
    seen.add(h.id);
    return true;
  });

  return { total, hotels: unique };
}

/**
 * 获取酒店详情
 */
export async function getHotelDetail(hotelId) {
  const data = await apiPost('/api/hotel/queryHotelDetail', {
    hotelId,
    langType: '0',
    mapType: '1',
    channelCode: CHANNEL_CODE,
  });

  const h = data.hotel;
  if (!h) return null;

  const pick = (v) => {
    if (!v) return '';
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'object') return v['0'] || v.zh || v.cn || '';
    return String(v);
  };

  return {
    id: String(h.innId || ''),
    name: pick(h.innName),
    fullName: pick(h.innName),
    address: pick(h.address),
    city: pick(h.cityName),
    brandCode: String(h.brandCode || ''),
    brandName: pick(h.brandName),
    totalRoom: Number(h.totalRoom || 0),
    phone: String(h.innPhone || h.mainPhone || ''),
    openDate: String(h.openDate || ''),
    coordinate: h.coordinate || null,
  };
}

/**
 * 获取房型价格列表
 */
export async function getRoomRates(hotelId, checkIn, checkOut, opts = {}) {
  const beginDate = checkIn;
  const endDate = checkOut;
  const days = Math.max(1, Math.round((new Date(endDate) - new Date(beginDate)) / 86400000));

  const rooms = await apiPost('/api/hotel/queryRoomRateList', {
    channelCode: CHANNEL_CODE,
    langType: 'LANG_ZH',
    innId: hotelId,
    beginDate,
    endDate,
    days,
    brandId: opts.brandCode || '',
  }, { referer: `${BASE_URL}/HotelDetail/` });

  if (!Array.isArray(rooms)) return [];

  return rooms.map(r => {
    const pick = (v) => {
      if (!v) return '';
      if (typeof v === 'string') return v.trim();
      if (typeof v === 'object') return v['0'] || '';
      return String(v);
    };

    const rates = (r.rate || []).map(rp => ({
      rateCode: rp.roomRateCode || '',
      rateName: pick(rp.roomRateName) || rp.roomRateName || '',
      originalPrice: Number(rp.originalRate || 0),
      sellingPrice: Number(rp.sellingRate || 0),
      breakfast: Number(rp.breakfastCount || 0),
      breakfastDetail: pick(rp.breakfastDetail),
      stock: rp.quota != null ? Number(rp.quota) : null,
      canCancel: Boolean(rp.canCancelBook),
      cancelInfo: rp.cancelInfo ? pick(rp.cancelInfo.cancelTitle) : '',
      mustPay: Boolean(rp.mustPay),
      productType: rp.productType || '',
    }));

    // 按价格排序
    rates.sort((a, b) => a.sellingPrice - b.sellingPrice);

    return {
      roomTypeCode: r.roomTypeCode || '',
      roomTypeName: pick(r.roomTypeName),
      bedType: pick(r.bedTypeBeans?.[0]?.dictName),
      bedWidth: pick(r.bedWidthsBeans?.[0]?.dictName),
      area: r.area || '',
      floor: r.starFloor && r.endFloor ? `${r.starFloor}-${r.endFloor}` : '',
      window: r.window === '1' ? '有窗' : r.window === '0' ? '无窗' : '',
      maxCheckIn: Number(r.maxCheckIn || 2),
      lowestRate: Number(r.lowestRate || 0),
      rates,
    };
  }).filter(r => r.rates.length > 0 || r.lowestRate > 0);
}

/**
 * 获取全量城市代码
 */
export async function getAllCities() {
  const data = await apiPost('/api/hotel/queryAllCites', {
    channelCode: CHANNEL_CODE,
  });

  const cityMap = {};
  const otaCitys = data.otaCitys || [];
  for (const c of otaCitys) {
    if (c.cityName && c.cityCode) {
      cityMap[c.cityName] = c.cityCode;
    }
  }
  return cityMap;
}

/**
 * 获取城市品牌列表
 */
export async function getCityBrands(cityCode) {
  const data = await apiPost('/api/hotel/queryBrandsByCityCode', {
    cityCode,
    channelCode: CHANNEL_CODE,
  });
  return data.cityBrands || [];
}

/**
 * 并发控制工具（带速率限制）
 */
export async function runConcurrent(tasks, concurrency = 2) {
  const results = [];
  const executing = new Set();
  
  for (const task of tasks) {
    const p = task().then(r => { 
      executing.delete(p); 
      return r; 
    });
    executing.add(p);
    results.push(p);
    
    if (executing.size >= concurrency) {
      await Promise.race(executing);
    }
  }
  
  return Promise.all(results);
}

/**
 * 批量获取多家酒店房价（并发控制）
 */
export async function batchGetRoomRates(hotelIds, checkIn, checkOut, opts = {}) {
  const concurrency = opts.concurrency || 2;
  const tasks = hotelIds.map(id => async () => {
    try {
      const rooms = await getRoomRates(id, checkIn, checkOut, opts);
      return { id, rooms, ok: true };
    } catch (e) {
      logger.warn(`获取 ${id} 房价失败: ${e.message} (${e.type || 'unknown'})`);
      return { id, rooms: [], ok: false, error: e.message, errorType: e.type };
    }
  });
  return runConcurrent(tasks, concurrency);
}

export default {
  searchHotels,
  getHotelDetail,
  getRoomRates,
  getAllCities,
  getCityBrands,
  batchGetRoomRates,
  runConcurrent,
  ApiError,
};
