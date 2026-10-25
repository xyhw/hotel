import * as h5Api from '../../lib/jj-h5-api.mjs';
import { pickJinjiangCoord } from '../../lib/jj-h5-api.mjs';
import * as pcApi from '../../lib/jj-api.mjs';
import { findCityCode } from '../../lib/city-codes.mjs';
import { buildStoredHotelId } from '../providerCatalog.mjs';
import { normalizeProviderDistanceMeters } from '../providerDistance.mjs';
import { buildHotelDetailUrl } from '../../utils/hotel-url.mjs';

export const jinjiangProvider = {
  id: 'jinjiang',
  capabilities: ['search', 'nearby'],

  async searchHotels(keyword, city = '上海') {
    const { code: cityCode, matchedCity } = await findCityCode(city);
    if (!cityCode) {
      console.warn(`[hotelSearch] 未找到城市: ${city}`);
      return [];
    }

    const today = new Date().toISOString().split('T')[0];
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

    let hotels = [];

    try {
      const result = await h5Api.searchHotels(cityCode, {
        keyword,
        checkIn: today,
        checkOut: tomorrow,
        pageSize: 20,
      });
      hotels = result?.hotels || [];
      console.log(`[hotelSearch] H5 ${matchedCity}(${cityCode}) 「${keyword}」返回 ${hotels.length} 家`);
    } catch (error) {
      console.warn(`[hotelSearch] H5 失败: ${error.message}，降级 PC API`);
      try {
        const result = await pcApi.searchHotels(cityCode, keyword, today, tomorrow);
        hotels = result?.hotels || [];
        console.log(`[hotelSearch] PC ${matchedCity} 「${keyword}」返回 ${hotels.length} 家`);
      } catch (fallbackError) {
        console.error(`[hotelSearch] PC 也失败: ${fallbackError.message}`);
      }
    }

    return hotels.slice(0, 20).map((hotel) => {
      const providerHotelId = String(hotel.hotelId || hotel.id || '').trim();
      const hotelId = buildStoredHotelId('jinjiang', providerHotelId);
      const coord = pickJinjiangCoord(hotel);
      return {
        providerId: 'jinjiang',
        providerLabel: '锦江',
        providerHotelId,
        hotelId,
        name: hotel.hotelName || hotel.name,
        brand: hotel.brand || hotel.brandCode || '',
        city: hotel.city || matchedCity || city,
        cityCode,
        address: hotel.address || '',
        lat: coord.lat,
        lng: coord.lng,
        rating: hotel.score || hotel.rating || 0,
        price: hotel.lowestPrice || null,
        detailUrl: buildHotelDetailUrl(hotelId, { providerId: 'jinjiang', providerHotelId }),
      };
    });
  },

  async searchNearby(lat, lng, radiusKm = 3, city = '') {
    try {
      const fallbackCode = process.env.NEARBY_CITY_CODE || 'AR04567';
      const cityMatch = city ? await findCityCode(city) : { code: '' };
      const cityCode = cityMatch?.code || fallbackCode;
      const endOfDay = new Date(Date.now() + 86400000).toISOString().split('T')[0];

      const rows = await h5Api.searchNearbyByLocation(cityCode, {
        loLat: lat,
        loLng: lng,
        endOfDay,
        days: 1,
        size: 50,
        page: 0,
        sort: 1,
        isLoDistance: 1,
      });

      const hotels = Array.isArray(rows) ? rows : [];
      const maxDistanceMeters = Number(radiusKm) > 0 ? Number(radiusKm) * 1000 : Infinity;

      return hotels
        .filter((hotel) => hotel.id && (hotel.distance == null || hotel.distance <= maxDistanceMeters))
        .slice(0, 20)
        .map((hotel) => {
          const providerHotelId = String(hotel.id || '').trim();
          const hotelId = buildStoredHotelId('jinjiang', providerHotelId);
          const coord = pickJinjiangCoord(hotel);
          return {
            providerId: 'jinjiang',
            providerLabel: '锦江',
            providerHotelId,
            hotelId,
            name: hotel.name,
            brand: hotel.brandName || hotel.brand || '',
            city: hotel.cityName || hotel.city || '',
            cityCode,
            address: hotel.address || '',
            lat: coord.lat,
            lng: coord.lng,
            distance: normalizeProviderDistanceMeters('jinjiang', hotel.distance),
            detailUrl: buildHotelDetailUrl(hotelId, { providerId: 'jinjiang', providerHotelId }),
          };
        });
    } catch (error) {
      console.error('[hotelSearch] searchNearby error:', error.message);
      return [];
    }
  },

  async searchGeoHotels(lat, lng, radiusKm = 3, city = '', options = {}) {
    return this.searchNearby(lat, lng, radiusKm, city, options);
  },
};
