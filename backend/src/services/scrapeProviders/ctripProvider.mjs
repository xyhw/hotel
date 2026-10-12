// src/services/scrapeProviders/ctripProvider.mjs
// 携程 provider（T3）：scrape（浏览器房态采集）+ search（首页联想搜索，T3.2）。
// 采集走 scraper.mjs 的 ctrip_browser 通道（lib/ctrip-browser.mjs：CloakBrowser 单例 +
// 登录态复用 + 房态接口监听）；搜索走 lib/ctrip-browser.searchCtripHotels
// （www.ctrip.com 首页 #_allSearchKeyword 联想候选，
//  对标 MetaInFLow/ctrip-hotel-price-collector：输入→点击→.search_list_hotel 候选提取）。
import { buildStoredHotelId, getProviderLabel } from '../providerCatalog.mjs';
import { buildHotelDetailUrl } from '../../utils/hotel-url.mjs';
import { searchCtripHotels } from '../../lib/ctrip-browser.mjs';

export const ctripProvider = {
  id: 'ctrip',
  capabilities: ['scrape', 'search'],

  async searchHotels(keyword, city = '', options = {}) {
    const limit = Number(options?.limit) > 0 ? Number(options.limit) : 10;
    const result = await searchCtripHotels(keyword, { city, limit });
    if (!result?.ok) {
      console.warn(
        `[hotelSearch] ctrip 搜索失败: ${result?.code || 'UNKNOWN'} ${result?.error || ''}`
      );
      return [];
    }
    return (result.rows || []).map((row) => {
      const providerHotelId = String(row.providerHotelId || '').trim();
      const hotelId = buildStoredHotelId('ctrip', providerHotelId);
      return {
        providerId: 'ctrip',
        providerLabel: getProviderLabel('ctrip'),
        providerHotelId,
        hotelId,
        name: row.name,
        brand: '', // 联想候选不含品牌，采集阶段可补
        city: row.city || city || '',
        cityCode: row.cityId || '', // 携程 cityid（独立体系，区别于锦江 AR 码）
        address: row.district || '', // 联想只给到省-市-商圈/地标级
        lat: null,
        lng: null,
        rating: 0, // 联想候选不含评分/价格，由用户确认后采集补全
        price: null,
        detailUrl: buildHotelDetailUrl(hotelId, { providerId: 'ctrip', providerHotelId }),
      };
    });
  },
};
