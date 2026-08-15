// browser-fallback-stub.mjs -> 已替换为真实浏览器降级实现
import { chromium } from 'playwright';
import { existsSync } from 'fs';
import { logger } from './logger.mjs';
import { config } from './config.mjs';

const BASE_URL = 'https://hotel.bestwehotel.com';

let _browser = null;

async function getBrowser() {
  if (!_browser) {
    const executablePath = config.PLAYWRIGHT?.executablePath;
    const hasChromium = executablePath && existsSync(executablePath);
    _browser = await chromium.launch({
      executablePath: hasChromium ? executablePath : undefined,
      headless: config.PLAYWRIGHT?.headless !== false,
    });
  }
  return _browser;
}

async function newPage() {
  const browser = await getBrowser();
  const context = await browser.newContext({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    userAgent: config.SCRAPER?.userAgent,
  });
  const page = await context.newPage();
  return { context, page };
}

function pick(v) {
  if (!v) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') return v['0'] || v.zh || v.cn || '';
  return String(v);
}

export async function closeBrowser() {
  if (_browser) {
    await _browser.close();
    _browser = null;
  }
}

export async function searchHotels(cityCode, cityName, keyword, checkIn, checkOut) {
  logger.info(`[浏览器降级] 搜索: ${keyword} (${cityName || cityCode || ''})`);
  const { context, page } = await newPage();
  try {
    await page.goto(`${BASE_URL}/`, {
      waitUntil: 'domcontentloaded',
      timeout: config.PLAYWRIGHT?.timeout || 30000,
    });

    await page.goto(`${BASE_URL}/HotelSearch/?cityName=${encodeURIComponent(cityName || '')}`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });

    await page.waitForFunction(
      () => window.angular && document.querySelector('[ng-controller]'),
      { timeout: 15000 },
    ).catch(() => null);

    await page.waitForTimeout(config.PLAYWRIGHT?.waitForTimeout || 2500);

    const ok = await page.evaluate(({ kw, code, cn }) => {
      try {
        const scope = angular.element(document.querySelector('[ng-controller]')).scope();
        if (code) {
          scope.selectedCityCode = code;
          scope.selectedCityName = cn || scope.selectedCityName;
        }
        scope.params.keyword = kw;
        scope.$apply();
        scope.queryHotels(1);
        scope.$apply();
        return true;
      } catch {
        return false;
      }
    }, { kw: keyword, code: cityCode, cn: cityName });

    if (!ok) return { total: 0, hotels: [] };

    await page.waitForTimeout(2500);

    const data = await page.evaluate(() => {
      try {
        const scope = angular.element(document.querySelector('[ng-controller]')).scope();
        return {
          total: scope.pagination?.totalRecords || 0,
          hotels: (scope.hotelList || []).map(h => ({
            id: String(h.hotelId || ''),
            name: String(h.hotelName || ''),
            fullName: String(h.hotelName || ''),
            address: String(h.hotelAddress || ''),
            brandCode: String(h.hotelBrand || ''),
            score: Number(h.hotelScore || 0),
            lowestPrice: Number(h.hotelLowPrice || 0),
          })),
        };
      } catch {
        return { total: 0, hotels: [] };
      }
    });

    return data;
  } finally {
    await context.close();
  }
}

export async function verifyHotelById(hotelId) {
  logger.info(`[浏览器降级] 验证: ${hotelId}`);
  const today = new Date().toISOString().split('T')[0];
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

  const { context, page } = await newPage();
  try {
    await page.goto(`${BASE_URL}/HotelDetail/?hotelId=${hotelId}&checkInDate=${today}&checkOutDate=${tomorrow}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForFunction(
      () => window.angular && document.querySelector('[ng-controller]'),
      { timeout: 10000 },
    ).catch(() => null);
    await page.waitForTimeout(2000);

    return await page.evaluate(() => {
      try {
        const scope = angular.element(document.querySelector('[ng-controller]')).scope();
        if (!scope?.hotelInfo) return null;
        const h = scope.hotelInfo;
        const pickInner = (v) => {
          if (!v) return '';
          if (typeof v === 'string') return v.trim();
          if (typeof v === 'object') return v['0'] || '';
          return String(v);
        };
        return {
          id: String(h.innId || ''),
          name: pickInner(h.innName),
          fullName: pickInner(h.innName),
          address: pickInner(h.address),
          city: pickInner(h.cityName),
          totalRoom: Number(h.totalRoom || 0),
        };
      } catch {
        return null;
      }
    });
  } finally {
    await context.close();
  }
}

export async function getHotelRoomRates(hotelId, checkIn, checkOut) {
  logger.info(`[浏览器降级] 详情: ${hotelId}`);
  const url = `${BASE_URL}/HotelDetail/?hotelId=${hotelId}&checkInDate=${checkIn}&checkOutDate=${checkOut}`;
  return getHotelRoomRatesByUrl(url);
}

export async function getHotelRoomRatesByUrl(url) {
  logger.info(`[浏览器] 直接访问 URL: ${url}`);
  const { context, page } = await newPage();
  try {
    await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: config.PLAYWRIGHT?.timeout || 30000,
    });

    await page.waitForFunction(
      () => window.angular && document.querySelector('[ng-controller]'),
      { timeout: 15000 },
    ).catch(() => null);

    await page.waitForTimeout(3000);

    const data = await page.evaluate(() => {
      try {
        const scope = angular.element(document.querySelector('[ng-controller]')).scope();
        if (!scope?.hotelInfo || !scope?.roomList) {
          return { error: 'data_not_ready' };
        }

        const pickInner = (v) => {
          if (!v) return '';
          if (typeof v === 'string') return v.trim();
          if (typeof v === 'object') return v['0'] || v.zh || v.cn || '';
          return String(v);
        };

        const info = scope.hotelInfo;
        const roomList = scope.roomList || [];

        const rooms = roomList.map(room => {
          const rates = (room.rate || [])
            .map(r => ({
              rateCode: r.roomRateCode || '',
              rateName: pickInner(r.roomRateName) || r.roomRateName || '',
              originalPrice: Number(r.originalRate || 0),
              sellingPrice: Number(r.sellingRate || 0),
              breakfast: Number(r.breakfastCount || 0),
              breakfastDetail: pickInner(r.breakfastDetail),
              stock: r.quota != null ? Number(r.quota) : null,
            }))
            .filter(x => x.sellingPrice > 0)
            .sort((a, b) => a.sellingPrice - b.sellingPrice);

          return {
            roomTypeName: pickInner(room.roomTypeName),
            bedType: pickInner(room.bedTypeDesc),
            area: room.area || '',
            lowestRate: rates[0]?.sellingPrice || 0,
            rates,
          };
        }).filter(r => r.rates.length > 0);

        return {
          hotelId: pickInner(info.innId),
          hotelName: pickInner(info.innName),
          totalRoom: Number(info.totalRoom || 0),
          address: pickInner(info.address),
          brandCode: String(info.brandCode || ''),
          rooms,
        };
      } catch (e) {
        return { error: e.message };
      }
    });

    if (data?.error) return { error: data.error };
    logger.success(`[浏览器] URL 访问成功: ${data.rooms?.length || 0} 种房型`);
    return data;
  } catch (e) {
    return { error: e.message || 'browser_fallback_failed' };
  } finally {
    await context.close();
  }
}

export default {
  searchHotels,
  verifyHotelById,
  closeBrowser,
  getHotelRoomRates,
  getHotelRoomRatesByUrl,
};
