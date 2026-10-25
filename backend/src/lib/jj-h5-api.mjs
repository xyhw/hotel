// H5 移动端 API 客户端
// Base URL: https://booking.bestwehotel.com/proxy/

import { logger } from './logger.mjs';
import { getNextUserAgent } from './user-agent.mjs';
import { sleep } from './helpers.mjs';
import { calculateDistance } from './geo.mjs';

const BASE_URL = 'https://booking.bestwehotel.com/proxy';
const CHANNEL_CODE = 'CA00007';

/**
 * API 错误
 */
export class H5ApiError extends Error {
  constructor(message, code, type) {
    super(message);
    this.name = 'H5ApiError';
    this.code = code;
    this.type = type;
  }
}

/**
 * 通用请求方法
 */
async function apiPost(path, body, opts = {}) {
  const url = `${BASE_URL}${path}`;
  
  const headers = {
    'Content-Type': 'application/json;charset=UTF-8',
    'Accept': 'application/json, text/plain, */*',
    'User-Agent': getNextUserAgent(),
    'Origin': 'https://booking.bestwehotel.com',
    'Referer': 'https://booking.bestwehotel.com/wehotelapp/hotel/index.html',
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: opts.signal,
    });

    if (res.status === 429) {
      throw new H5ApiError('Rate limit exceeded', 429, 'RATE_LIMIT');
    }
    if (res.status === 403) {
      throw new H5ApiError('Access forbidden', 403, 'AUTH');
    }
    if (!res.ok) {
      throw new H5ApiError(`HTTP ${res.status}`, res.status, 'NETWORK');
    }

    const data = await res.json();

    // 调试：打印原始响应
    logger.debug('[H5 API] 原始响应:', JSON.stringify(data).substring(0, 500));

    // 检查业务错误
    // H5 API 返回格式：
    // 1. { msgCode: 0, message: "成功", data: {...} }
    // 2. { msgCode: 100, message: "请求成功", result: {...} }
    const msgCode = data.msgCode || data.code;
    if (msgCode !== undefined && msgCode !== 0 && msgCode !== '0' && msgCode !== 100 && msgCode !== '100') {
      throw new H5ApiError(
        data.message || data.msg || 'Unknown error',
        msgCode,
        'BUSINESS'
      );
    }

    return data.data || data.result || data;
  } catch (e) {
    if (e instanceof H5ApiError) throw e;
    throw new H5ApiError(e.message, 0, 'NETWORK');
  }
}

/**
 * 搜索酒店（H5 版本）
 * @param {string} cityCode - 城市代码
 * @param {Object} options - 搜索选项
 * @returns {Promise<Object>} { total, hotels }
 */
export async function searchHotels(cityCode, options = {}) {
  const {
    checkIn,
    checkOut,
    keyword = '',
    sort = 7,           // 排序方式：7=综合排序, 1=距离排序
    page = 1,
    pageSize = 20,
    isLoDistance = 0,   // 是否按距离排序
    businessZoneId,     // 商圈ID
    labelIds = [],      // 标签ID列表
    latitude,           // 纬度（用于附近搜索）
    longitude,          // 经度（用于附近搜索）
  } = options;

  // 转换日期为时间戳
  const checkInDate = checkIn ? new Date(checkIn).getTime() : Date.now();
  const checkOutDate = checkOut ? new Date(checkOut).getTime() : Date.now() + 86400000;

  const body = {
    cityCode,
    checkInDate,
    checkOutDate,
    isBiz: false,
    isLocal: 0,
    sort,
    page,
    pageSize,
    country: 0,
    isLoDistance,
    isFacility: 1,
    isSmartFacility: 1,
    isSmartService: 1,
    isLabelMap: 1,
    isPriMemHotel: 0,
    onlyEnoughPoint: false,
    guestInfo: {
      roomNum: 1,
      adultNum: 1,
      childAge: []
    },
    isReturnStr: '1,2,3,4',
    channelCode: CHANNEL_CODE,
    languageCode: 0,
    clientInfo: null,
  };

  // 添加可选参数
  if (keyword) body.keyword = keyword;
  if (businessZoneId) body.businessZoneId = businessZoneId;
  if (labelIds.length > 0) body.labelIds = labelIds;
  if (latitude && longitude) {
    body.blat = latitude;
    body.blng = longitude;
  }

  logger.debug(`[H5 API] 搜索酒店: ${cityCode}, page=${page}`);

  const response = await apiPost('/trip-search/search/findHotel', body);
  
  // 响应格式：{ result: { data: [...], total: ... } }
  const result = response.result || response;
  const hotelList = result.data || result.hotelList || result.hotels || [];

  // 映射酒店数据
  const mapHotel = (h) => {
    // 计算距离（如果提供了经纬度）
    let distance = 0;
    if (latitude && longitude && h.blat && h.blng) {
      distance = calculateDistance(latitude, longitude, h.blat, h.blng);
    } else if (h.distance != null && h.distance > 0) {
      distance = h.distance;
    }
    
    return {
      id: String(h.innId || h.chainCode || h.hotelId || h.id || ''),
      name: String(h.innName || h.hotelName || h.name || ''),
      fullName: String(h.innName || h.hotelName || h.name || ''),
      address: String(h.address || h.hotelAddress || ''),
      brandCode: String(h.brandId || h.brandCode || h.hotelBrand || ''),
      brandName: String(h.brandName || ''),
      score: Number(h.score || h.hotelScore || 0),
      scoreDesc: String(h.scoreDesc || ''),
      lowestPrice: Number(h.lowerPrice || h.lowestPrice || h.hotelLowPrice || 0),
      distance,
      businessZone: String(h.bizName || h.businessZone || ''),
      latitude: Number(h.blat || h.latitude || h.lat || 0),
      longitude: Number(h.blng || h.longitude || h.lng || 0),
      cityCode: String(h.cityCode || ''),
      cityName: String(h.cityName || ''),
      districtName: String(h.districtName || ''),
    };
  };

  const hotels = hotelList.map(mapHotel);
  const total = result.total || result.totalCount || hotels.length;

  logger.success(`[H5 API] 搜索成功: ${hotels.length} 家酒店`);

  return { total, hotels };
}

/**
 * 获取商圈树
 * @param {string} cityCode - 城市代码
 * @returns {Promise<Array>} 商圈列表
 */
export async function getBusinessZoneTree(cityCode) {
  logger.debug(`[H5 API] 获取商圈树: ${cityCode}`);

  const data = await apiPost('/trip-basic/basic/getBusinessZoneTree', {
    cityCode,
    sceneType: 0,
    channelCode: CHANNEL_CODE,
    languageCode: 0,
    clientInfo: null,
  });

  const zones = data.hotMetro || data.businessZoneList || data.zones || [];
  
  logger.success(`[H5 API] 获取商圈树成功: ${zones.length} 个商圈`);

  return zones.map(z => ({
    id: String(z.id || z.businessZoneId || ''),
    name: String(z.poiName || z.name || z.businessZoneName || ''),
    parentId: String(z.parentId || ''),
    level: Number(z.level || 0),
    hotelCount: Number(z.hotelCount || 0),
    latitude: z.mapVO?.lat || z.latitude || 0,
    longitude: z.mapVO?.lng || z.longitude || 0,
  }));
}

/**
 * 获取标签数据
 * @param {string} cityCode - 城市代码
 * @param {string} endOfDay - 结束日期 (YYYY-MM-DD)
 * @returns {Promise<Array>} 标签列表
 */
export async function getLabelData(cityCode, endOfDay) {
  logger.debug(`[H5 API] 获取标签数据: ${cityCode}`);

  const data = await apiPost('/trip-basic/basic/label/getLabelData', {
    cityCode,
    days: 1,
    endOfDay: endOfDay || new Date().toISOString().split('T')[0],
    channelCode: CHANNEL_CODE,
    languageCode: 0,
    clientInfo: null,
  });

  // data 本身就是数组
  const labels = Array.isArray(data) ? data : (data.labelList || data.labels || []);
  
  logger.success(`[H5 API] 获取标签成功: ${labels.length} 个标签`);

  return labels.map(l => ({
    id: String(l.labelType || l.id || l.labelId || ''),
    name: String(l.labelName || l.name || ''),
    type: String(l.labelType || l.type || ''),
    attribute: String(l.attribute || ''),
    sort: Number(l.sort || 0),
  }));
}

/**
 * 获取城市列表
 * @returns {Promise<Array>} 城市列表
 */
export async function getCityList() {
  logger.debug('[H5 API] 获取城市列表');

  const data = await apiPost('/trip-basic/basic/getCity', {
    country: 0,
    sceneType: 0,
    channelCode: CHANNEL_CODE,
    languageCode: 0,
    clientInfo: null,
  });

  const cities = data.otaCitys || data.cityList || data.cities || [];
  
  logger.success(`[H5 API] 获取城市列表成功: ${cities.length} 个城市`);

  return cities.map(c => ({
    code: String(c.cityCode || c.code || ''),
    name: String(c.cityName || c.name || ''),
    pinyin: String(c.pinyin || ''),
    initial: String(c.firstLetter || c.initial || ''),
  }));
}

/**
 * 构造 H5 搜索列表页 URL
 * 支持 cityname / cityName 两种参数；优先使用 cityname（验证可用）
 * @param {string} cityName - 城市名称（中文）
 * @param {Object} opts - 额外参数
 * @returns {string} URL
 */
export function buildH5SearchUrl(cityName, opts = {}) {
  const base = 'https://booking.bestwehotel.com/wehotelapp/hotel/index.html#/list';
  const params = new URLSearchParams();

  // 常规参数
  params.set('utm_campaign', opts.utm_campaign || 'H52026022501');
  params.set('from', opts.from || 'activity');
  params.set('country', String(opts.country ?? 0));
  params.set('isLoc', String(opts.isLoc ?? 0));

  // 重点：cityname 参数（用户反馈可直接城市名）
  if (cityName) {
    params.set('cityname', cityName);
  }

  // 兼容旧参数（可选）
  if (opts.cityCode) params.set('cityCode', opts.cityCode);
  if (opts.cityName) params.set('cityName', opts.cityName);
  if (opts.brand) params.set('brand', opts.brand);
  if (opts.checkInDate) params.set('checkInDate', opts.checkInDate);
  if (opts.checkOutDate) params.set('checkOutDate', opts.checkOutDate);
  if (opts.memberActCode) params.set('memberActCode', opts.memberActCode);
  if (opts.rateCode) params.set('rateCode', opts.rateCode);
  if (opts.rateType) params.set('rateType', opts.rateType);

  return `${base}?${params.toString()}`;
}

/**
 * 获取酒店详情（H5 版本）
 * @param {string} hotelId - 酒店ID
 * @returns {Promise<Object>} 酒店详情
 */
export async function getHotelDetail(hotelId) {
  logger.debug(`[H5 API] 获取酒店详情: ${hotelId}`);

  const data = await apiPost('/trip-inninfo-api/trip-inninfo-api/h5/getHotelInfo', {
    innId: hotelId,
    country: 0,
    channelCode: CHANNEL_CODE,
    languageCode: 0,
    clientInfo: null,
  });

  // 映射详情数据
  const hotel = data.hotelInfo || data;
  
  logger.success(`[H5 API] 获取详情成功: ${hotel.innName || hotel.name}`);

  return {
    id: String(hotel.innId || hotel.id || hotelId),
    name: String(hotel.innName || hotel.name || ''),
    fullName: String(hotel.innName || hotel.name || ''),
    address: String(hotel.address || ''),
    brandCode: String(hotel.brandId || hotel.brandCode || ''),
    brandName: String(hotel.brandName || ''),
    cityCode: String(hotel.cityCode || ''),
    cityName: String(hotel.cityName || ''),
    districtCode: String(hotel.districtCode || ''),
    districtName: String(hotel.districtName || ''),
    businessZone: String(hotel.bizName || hotel.businessZone || ''),
    totalRoom: Number(hotel.totalRoom || hotel.roomNum || 0),
    openDate: String(hotel.openDate || ''),
    decorationDate: String(hotel.decorationDate || ''),
    score: Number(hotel.score || 0),
    scoreDesc: String(hotel.scoreDesc || ''),
    latitude: Number(hotel.geo?.lat || hotel.blat || hotel.latitude || 0),
    longitude: Number(hotel.geo?.lng || hotel.blng || hotel.longitude || 0),
    phone: String(hotel.innPhone || hotel.phone || ''),
    description: String(hotel.description || hotel.desc || ''),
  };
}

export async function searchNearbyByLocation(cityCode, options = {}) {
  const {
    loLat,
    loLng,
    endOfDay,
    days = 1,
    size = 20,
    page = 0,
    sort = 1,
    isLoDistance = 1,
  } = options;

  const body = {
    cityCode,
    endOfDay,
    days,
    loLat,
    loLng,
    bzLng: '',
    bzLat: '',
    isLocal: 1,
    distance: '',
    isLoDistance,
    sort,
    size,
    page,
  };

  const response = await apiPost('/trip-search-common-foundation/map/by/hotel/search', body);
  const rows = response?.rows || response?.data?.rows || response?.result?.rows || [];

  return rows.map(r => ({
    id: String(r.innId || r.hotelId || r.id || ''),
    name: String(r.innName || r.hotelName || r.name || ''),
    lowerPrice: Number(r.lowerPrice || r.lowestPrice || 0),
    distance: r.distance != null ? Number(r.distance) : null,
    mapInfo: r.mapInfo || [],
  }));
}


/**
 * 获取房价列表（H5 版本）
 * @param {string} hotelId - 酒店ID
 * @param {string} checkIn - 入住日期 (YYYY-MM-DD)
 * @param {string} checkOut - 离店日期 (YYYY-MM-DD)
 * @param {Object} hotelInfo - 酒店信息（可选，包含 brandId, cityCode）
 * @returns {Promise<Array>} 房价列表
 */
export async function getRoomRates(hotelId, checkIn, checkOut, hotelInfo = null) {


  // 如果没有提供 hotelInfo，先获取详情
  let brandId, cityCode;
  if (hotelInfo && hotelInfo.brandCode && hotelInfo.cityCode) {
    brandId = hotelInfo.brandCode;
    cityCode = hotelInfo.cityCode;
  } else {
    logger.debug(`[H5 API] 缺少 brandId/cityCode，先获取详情`);
    const detail = await getHotelDetail(hotelId);
    brandId = detail.brandCode;
    cityCode = detail.cityCode;
  }

  const data = await apiPost('/trip-goods/hotel/v2/roomRateList', {
    innId: hotelId,
    brandId: brandId,
    beginDate: checkIn,
    endDate: checkOut,
    days: 1,
    country: '0',
    timeZone: 'GMT+8',
    cityCode: cityCode,
    dayUse: 0,
    primeFree: false,
    assetReload: false,
    channelCode: CHANNEL_CODE,
    languageCode: 0,
    clientInfo: null,
  });

  // 调试：打印原始响应
  logger.debug('[H5 API] 房价原始响应:', JSON.stringify(data).substring(0, 1000));

  // 映射房价数据
  const roomList = data.roomRate || data.roomList || data.rooms || [];
  
  const rooms = roomList.map(room => {
    const rateList = room.list || room.rateList || room.rates || [];
    
    // 映射权益数据
    const rates = rateList.map(rate => ({
      rateName: String(rate.roomRateName || rate.rateName || rate.name || '默认价'),
      rateCode: String(rate.roomRateCode || rate.rateCode || rate.code || ''),
      sellingPrice: Number(rate.sellingRate || rate.sellingPrice || rate.price || 0),
      originalPrice: Number(rate.originalRate || rate.originalPrice || 0),
      memberPrice: Number(rate.memberPrice || rate.memberRate || 0),
      stock: Number(rate.stock != null ? rate.stock : (rate.quota != null ? rate.quota : 999)),
      breakfast: Number(rate.breakfast || rate.breakfastCount || 0),
      breakfastDetail: rate.breakfastDetail ? JSON.stringify(rate.breakfastDetail) : '',
      cancelPolicy: rate.liveRule ? JSON.stringify(rate.liveRule) : '',
      canCancelBook: Number(rate.canCancelBook || 0),
    }));
    
    // 房型总库存 = 所有权益中的最大库存（因为权益共享房型库存）
    const maxRoomStock = rates.length > 0 
      ? Math.max(...rates.map(r => r.stock))
      : (room.maxRoom || 0);
    
    return {
      roomTypeName: String(room.roomTypeName || room.name || '未知房型'),
      roomTypeId: String(room.roomTypeId || room.id || ''),
      area: String(room.area || ''),
      bedType: String(room.bedType || ''),
      bedWidth: String(room.bedWidth || ''),
      window: String(room.window || ''),
      floor: String(room.floor || ''),
      maxRoom: maxRoomStock, // 使用计算出的最大库存
      lowestRate: Number(room.lowestRate || 0),
      originalRate: Number(room.originalRate || 0),
      rates,
    };
  });

  logger.success(`[H5 API] 获取房价成功: ${rooms.length} 种房型`);

  return rooms;
}

/**
 * 锦江坐标提取（2026-10-25 真实响应实测）：
 * - searchHotels 行有顶层 latitude/longitude；
 * - searchNearbyByLocation 行只有 mapInfo 双坐标系数组（mapType:0 高德系 / mapType:1 百度系）。
 * provider 两处映射共用；取不到 → null，不误判为 0。
 */
export function pickJinjiangCoord(hotel) {
  const src = hotel || {};
  const lat = toCoordNum(src.latitude ?? src.lat);
  const lng = toCoordNum(src.longitude ?? src.lng);
  if (lat != null && lng != null) return { lat, lng };
  const mapInfo = Array.isArray(src.mapInfo) ? src.mapInfo : [];
  const primary = mapInfo.find((m) => m && m.mapType === 0) || mapInfo[0] || null;
  if (primary) return { lat: toCoordNum(primary.lat), lng: toCoordNum(primary.lng) };
  return { lat: null, lng: null };
}

function toCoordNum(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export default {
  searchHotels,
  getHotelDetail,
  getRoomRates,
  getBusinessZoneTree,
  getLabelData,
  getCityList,
  buildH5SearchUrl,
};