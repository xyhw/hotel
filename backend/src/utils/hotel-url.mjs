import { normalizeProviderContext } from '../services/providerCatalog.mjs';

const DETAIL_BASE_URLS = {
  jinjiang: 'https://hotel.bestwehotel.com/HotelDetail/',
  huazhu: 'https://hweb-hotel.huazhu.com/hotels/hotelDetail',
  ctrip: 'https://hotels.ctrip.com/hotels/',
};

function appendStayDates(url, providerId, checkInDate, checkOutDate) {
  // ctrip 详情页用 checkIn/checkOut 参数且为路径式 URL（不拼 checkInDate/checkOutDate）
  const usesShortDateParams = providerId === 'huazhu' || providerId === 'ctrip';
  if (checkInDate) {
    if (providerId !== 'ctrip') url.searchParams.set('checkInDate', String(checkInDate));
    if (usesShortDateParams) url.searchParams.set('checkIn', String(checkInDate));
  }

  if (checkOutDate) {
    if (providerId !== 'ctrip') url.searchParams.set('checkOutDate', String(checkOutDate));
    if (usesShortDateParams) url.searchParams.set('checkOut', String(checkOutDate));
  }
}

export function buildHotelDetailUrl(hotelId, opts = {}) {
  const ctx = normalizeProviderContext({
    providerId: opts.providerId,
    providerHotelId: opts.providerHotelId,
    hotelId,
  });
  if (!ctx.providerHotelId) return '';

  // ctrip 为路径式 URL：/hotels/{id}.html（与 lib/ctrip-browser.mjs 实测形态一致）
  if (ctx.providerId === 'ctrip') {
    let ctripUrl;
    try {
      ctripUrl = new URL(`https://hotels.ctrip.com/hotels/${encodeURIComponent(ctx.providerHotelId)}.html`);
    } catch {
      return ''; // 构造失败视同无效 hotelId
    }
    appendStayDates(ctripUrl, 'ctrip', opts.checkInDate, opts.checkOutDate);
    ctripUrl.searchParams.set('crn', '1');
    ctripUrl.searchParams.set('adult', '2');
    ctripUrl.searchParams.set('children', '0');
    return ctripUrl.toString();
  }

  const base = DETAIL_BASE_URLS[ctx.providerId] || DETAIL_BASE_URLS.jinjiang;
  let url;
  try {
    url = new URL(base);
  } catch {
    return ''; // base 常量表白名单，不会触发；防御式兜底
  }
  url.searchParams.set('hotelId', ctx.providerHotelId);
  appendStayDates(url, ctx.providerId, opts.checkInDate, opts.checkOutDate);

  return url.toString();
}

export function withStayDates(rawUrl, hotelId, checkInDate, checkOutDate) {
  const ctx = normalizeProviderContext({ hotelId });
  const baseUrl = DETAIL_BASE_URLS[ctx.providerId] || DETAIL_BASE_URLS.jinjiang;
  const base = String(rawUrl || '').trim() || buildHotelDetailUrl(hotelId);
  if (!base) return '';

  let url;
  try {
    url = new URL(base, baseUrl);
  } catch {
    return ''; // rawUrl 非法且兜底构造也失败时不产出脏链接
  }
  if (ctx.providerId !== 'ctrip' && ctx.providerHotelId && !url.searchParams.get('hotelId')) {
    url.searchParams.set('hotelId', String(ctx.providerHotelId));
  }
  appendStayDates(url, ctx.providerId, checkInDate, checkOutDate);

  return url.toString();
}

export default {
  buildHotelDetailUrl,
  withStayDates,
};
