import { normalizeProviderContext } from '../services/providerCatalog.mjs';

const DETAIL_BASE_URLS = {
  jinjiang: 'https://hotel.bestwehotel.com/HotelDetail/',
  huazhu: 'https://hweb-hotel.huazhu.com/hotels/hotelDetail',
};

function appendStayDates(url, providerId, checkInDate, checkOutDate) {
  if (checkInDate) {
    url.searchParams.set('checkInDate', String(checkInDate));
    if (providerId === 'huazhu') url.searchParams.set('checkIn', String(checkInDate));
  }

  if (checkOutDate) {
    url.searchParams.set('checkOutDate', String(checkOutDate));
    if (providerId === 'huazhu') url.searchParams.set('checkOut', String(checkOutDate));
  }
}

export function buildHotelDetailUrl(hotelId, opts = {}) {
  const ctx = normalizeProviderContext({
    providerId: opts.providerId,
    providerHotelId: opts.providerHotelId,
    hotelId,
  });
  if (!ctx.providerHotelId) return '';

  const base = DETAIL_BASE_URLS[ctx.providerId] || DETAIL_BASE_URLS.jinjiang;
  const url = new URL(base);
  url.searchParams.set('hotelId', ctx.providerHotelId);
  appendStayDates(url, ctx.providerId, opts.checkInDate, opts.checkOutDate);

  return url.toString();
}

export function withStayDates(rawUrl, hotelId, checkInDate, checkOutDate) {
  const ctx = normalizeProviderContext({ hotelId });
  const baseUrl = DETAIL_BASE_URLS[ctx.providerId] || DETAIL_BASE_URLS.jinjiang;
  const base = String(rawUrl || '').trim() || buildHotelDetailUrl(hotelId);
  if (!base) return '';

  const url = new URL(base, baseUrl);
  if (ctx.providerHotelId && !url.searchParams.get('hotelId')) {
    url.searchParams.set('hotelId', String(ctx.providerHotelId));
  }
  appendStayDates(url, ctx.providerId, checkInDate, checkOutDate);

  return url.toString();
}

export default {
  buildHotelDetailUrl,
  withStayDates,
};
