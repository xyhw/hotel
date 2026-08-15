// 混合采集器 - 优先使用 H5 API，失败降级到 PC API

import { logger } from './logger.mjs';
import * as h5Api from './jj-h5-api.mjs';
import * as pcApi from './jj-api.mjs';
import { retryWithBackoff, ErrorCheckers } from './retry.mjs';

/**
 * 混合搜索酒店
 * @param {string} cityCode - 城市代码
 * @param {string} keyword - 关键词
 * @param {string} checkIn - 入住日期
 * @param {string} checkOut - 离店日期
 * @returns {Promise<Object>} { total, hotels, source }
 */
export async function searchHotels(cityCode, keyword, checkIn, checkOut) {
  logger.debug(`[混合采集] 搜索酒店: ${cityCode}, keyword=${keyword}`);
  
  // 优先尝试 H5 API
  try {
    const result = await retryWithBackoff(
      async () => {
        const data = await h5Api.searchHotels(cityCode, {
          keyword,
          checkIn,
          checkOut,
          pageSize: 10,
        });
        return { ...data, source: 'h5' };
      },
      {
        maxRetries: 2,
        baseDelay: 500,
        shouldRetry: ErrorCheckers.isRetryable,
        taskName: '[H5搜索]'
      }
    );
    
    logger.success(`[混合采集] H5 API 搜索成功: ${result.hotels.length} 家酒店`);
    return result;
    
  } catch (h5Error) {
    logger.warn(`[混合采集] H5 API 失败: ${h5Error.message}，降级到 PC API`);
    
    // 降级到 PC API
    try {
      const result = await retryWithBackoff(
        async () => {
          const data = await pcApi.searchHotels(cityCode, keyword, checkIn, checkOut);
          return { ...data, source: 'pc' };
        },
        {
          maxRetries: 2,
          baseDelay: 1000,
          shouldRetry: ErrorCheckers.isRetryable,
          taskName: '[PC搜索]'
        }
      );
      
      logger.success(`[混合采集] PC API 搜索成功: ${result.hotels.length} 家酒店`);
      return result;
      
    } catch (pcError) {
      logger.error(`[混合采集] 两个 API 都失败了`);
      throw new Error(`搜索失败: H5(${h5Error.message}), PC(${pcError.message})`);
    }
  }
}

/**
 * 混合获取酒店详情（H5 优先，PC 降级）
 * @param {string} hotelId - 酒店ID
 * @returns {Promise<Object>} 酒店详情
 */
export async function getHotelDetail(hotelId) {
  logger.debug(`[混合采集] 获取酒店详情: ${hotelId}`);
  
  // 优先尝试 H5 API
  try {
    const detail = await retryWithBackoff(
      async () => await h5Api.getHotelDetail(hotelId),
      {
        maxRetries: 2,
        baseDelay: 500,
        shouldRetry: ErrorCheckers.isRetryable,
        taskName: '[H5详情]'
      }
    );
    
    logger.success(`[混合采集] H5 获取详情成功: ${detail.name}`);
    stats.h5Success++;
    return { ...detail, source: 'h5' };
    
  } catch (h5Error) {
    logger.warn(`[混合采集] H5 详情失败: ${h5Error.message}，降级到 PC API`);
    stats.h5Fail++;
    
    // 降级到 PC API
    try {
      const detail = await retryWithBackoff(
        async () => await pcApi.getHotelDetail(hotelId),
        {
          maxRetries: 2,
          baseDelay: 500,
          shouldRetry: ErrorCheckers.isRetryable,
          taskName: '[PC详情]'
        }
      );
      
      logger.success(`[混合采集] PC 获取详情成功: ${detail.name}`);
      stats.pcSuccess++;
      return { ...detail, source: 'pc' };
      
    } catch (pcError) {
      logger.error(`[混合采集] 两个 API 都失败了`);
      stats.pcFail++;
      throw new Error(`详情失败: H5(${h5Error.message}), PC(${pcError.message})`);
    }
  }
}

/**
 * 混合获取房价（H5 优先，PC 降级）
 * @param {string} hotelId - 酒店ID
 * @param {string} checkIn - 入住日期
 * @param {string} checkOut - 离店日期
 * @param {Object} hotelInfo - 酒店信息（可选）
 * @returns {Promise<Array>} 房价列表
 */
export async function getRoomRates(hotelId, checkIn, checkOut, hotelInfo = null) {
  logger.debug(`[混合采集] 获取房价: ${hotelId}, ${checkIn} → ${checkOut}`);
  
  // 优先尝试 H5 API
  try {
    const rates = await retryWithBackoff(
      async () => await h5Api.getRoomRates(hotelId, checkIn, checkOut, hotelInfo),
      {
        maxRetries: 2,
        baseDelay: 500,
        shouldRetry: ErrorCheckers.isRetryable,
        taskName: '[H5房价]'
      }
    );
    
    logger.success(`[混合采集] H5 获取房价成功: ${rates.length} 种房型`);
    stats.h5Success++;
    return rates;
    
  } catch (h5Error) {
    logger.warn(`[混合采集] H5 房价失败: ${h5Error.message}，降级到 PC API`);
    stats.h5Fail++;
    
    // 降级到 PC API
    try {
      const rates = await retryWithBackoff(
        async () => await pcApi.getRoomRates(hotelId, checkIn, checkOut),
        {
          maxRetries: 2,
          baseDelay: 500,
          shouldRetry: ErrorCheckers.isRetryable,
          taskName: '[PC房价]'
        }
      );
      
      logger.success(`[混合采集] PC 获取房价成功: ${rates.length} 种房型`);
      stats.pcSuccess++;
      return rates;
      
    } catch (pcError) {
      logger.error(`[混合采集] 两个 API 都失败了`);
      stats.pcFail++;
      throw new Error(`房价失败: H5(${h5Error.message}), PC(${pcError.message})`);
    }
  }
}

/**
 * 获取商圈树（仅 H5 支持）
 * @param {string} cityCode - 城市代码
 * @returns {Promise<Array>} 商圈列表
 */
export async function getBusinessZoneTree(cityCode) {
  logger.debug(`[混合采集] 获取商圈树: ${cityCode}`);
  
  try {
    const zones = await retryWithBackoff(
      async () => await h5Api.getBusinessZoneTree(cityCode),
      {
        maxRetries: 2,
        baseDelay: 500,
        shouldRetry: ErrorCheckers.isRetryable,
        taskName: '[商圈树]'
      }
    );
    
    logger.success(`[混合采集] 获取商圈树成功: ${zones.length} 个商圈`);
    return zones;
    
  } catch (e) {
    logger.error(`[混合采集] 获取商圈树失败: ${e.message}`);
    throw e;
  }
}

/**
 * 统计 API 使用情况
 */
export const stats = {
  h5Success: 0,
  h5Fail: 0,
  pcSuccess: 0,
  pcFail: 0,
  
  reset() {
    this.h5Success = 0;
    this.h5Fail = 0;
    this.pcSuccess = 0;
    this.pcFail = 0;
  },
  
  print() {
    const total = this.h5Success + this.h5Fail + this.pcSuccess + this.pcFail;
    if (total === 0) return;
    
    logger.section('API 使用统计');
    logger.table([
      { API: 'H5', 成功: this.h5Success, 失败: this.h5Fail, 成功率: `${((this.h5Success / (this.h5Success + this.h5Fail || 1)) * 100).toFixed(1)}%` },
      { API: 'PC', 成功: this.pcSuccess, 失败: this.pcFail, 成功率: `${((this.pcSuccess / (this.pcSuccess + this.pcFail || 1)) * 100).toFixed(1)}%` },
    ]);
  }
};

export default {
  searchHotels,
  getHotelDetail,
  getRoomRates,
  getBusinessZoneTree,
  stats,
};