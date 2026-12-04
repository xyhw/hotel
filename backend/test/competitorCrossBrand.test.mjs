// 竞争圈跨品牌打通回归守护
//
// 背景：我的酒店可能是锦江、竞争圈酒店可能是华住。旧实现把 providerId 传进 searchNearby，
// runProviderChain 见状只跑单一 provider → 候选永远锁死同集团。
//
// 关键约束（踩过的坑）：
//  1. 华住 searchNearby 忽略坐标，必须有「华住本店 ID」当参考店；锦江店的 id 传给华住 API 无效。
//     → 跨品牌不能简单地对所有 provider 调 searchNearby，必须让「其他品牌」走 geo/POI 检索。
//  2. getActiveProviders() 默认读 process.env.SCRAPE_SEARCH_PROVIDERS（示例值就是 'jinjiang'），
//     只删 providerId 会让改动在生产静默失效 → 必须显式传 providerIds。
//  3. 华住 geo 搜索缺 city 与 cityCode 时不能回落到上海；但 helper 仍须调用其他品牌分支，由 provider 安全拒绝。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRoomsStats } from '../src/services/scrapeService.mjs';

const hotelsRoute = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');
const scrapeSrc = readFileSync(new URL('../src/services/scrapeService.mjs', import.meta.url), 'utf8');
const geoSearchSrc = readFileSync(new URL('../src/services/geoHotelSearch.mjs', import.meta.url), 'utf8');

function extractRoute(src, routeDecl) {
  const start = src.indexOf(routeDecl);
  if (start === -1) return '';
  const rest = src.slice(start + routeDecl.length);
  const nextDecl = rest.search(/\nrouter\.(get|post|put|delete|patch)\(/);
  return nextDecl === -1 ? rest : rest.slice(0, nextDecl);
}

function extractCalls(src, name) {
  const calls = [];
  let idx = 0;
  while (true) {
    const start = src.indexOf(`${name}(`, idx);
    if (start === -1) break;
    let depth = 0;
    let end = start + name.length;
    for (; end < src.length; end++) {
      if (src[end] === '(') depth++;
      else if (src[end] === ')') { depth--; if (depth === 0) break; }
    }
    calls.push(src.slice(start, end + 1));
    idx = end;
  }
  return calls;
}

describe('采集房态缺失口径', () => {
  it('缺失的库存不得默认判为售罄', () => {
    const result = buildRoomsStats([{ roomType: '标准大床房', rates: [{ name: '默认价', price: 280 }] }]);
    assert.equal(result.rooms[0].stock, null);
    assert.equal(result.rooms[0].status, '未知');
    assert.equal(result.soldOutRate, null);
  });

  it('明确的零库存仍判为售罄', () => {
    const result = buildRoomsStats([{ roomType: '标准大床房', maxRoom: 0, rates: [{ name: '默认价', price: 280, quota: 0 }] }]);
    assert.equal(result.rooms[0].stock, 0);
    assert.equal(result.rooms[0].status, '售罄');
    assert.equal(result.soldOutRate, 100);
  });
});

describe('竞争圈跨品牌回归守护', () => {
  it('A: 品牌拆分纯函数——本店品牌走参考店、另一品牌走 geo', async () => {
    const { resolveCrossBrandProviderIds } = await import('../src/services/geoHotelSearch.mjs');
    assert.deepEqual(resolveCrossBrandProviderIds('jinjiang'), { ownProviderId: 'jinjiang', otherProviderIds: ['huazhu'] });
    assert.deepEqual(resolveCrossBrandProviderIds('huazhu'), { ownProviderId: 'huazhu', otherProviderIds: ['jinjiang'] });
    // 存量数据 providerId 缺省即锦江
    assert.deepEqual(resolveCrossBrandProviderIds(''), { ownProviderId: 'jinjiang', otherProviderIds: ['huazhu'] });
  });

  it('B: 本店与跨品牌 geo rows 均进入最终候选结果', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    let geoOptions;
    const rows = await searchNearbyCrossBrand({
      lat: 31.2,
      lng: 121.4,
      city: '上海',
      cityCode: 'SHA',
      providerId: 'jinjiang',
      providerHotelId: 'jj-main',
      hotelId: 'jj-main',
    }, {
      searchNearby: async () => [{ hotelId: 'jj-near', providerId: 'jinjiang', name: '锦江附近店' }],
      searchGeoHotels: async (_lat, _lng, _city, options) => {
        geoOptions = options;
        return { results: [{ hotelId: 'huazhu:hz-near', providerId: 'huazhu', name: '华住附近店' }] };
      },
    });
    assert.deepEqual(rows.map((row) => row.hotelId), ['jj-near', 'huazhu:hz-near']);
    assert.deepEqual(geoOptions.providerIds, ['jinjiang', 'huazhu']);
  });

  it('②-d: 本店为携程时 own 路直接跳过——不打携程，候选仅来自 geo 路（锦江/华住）', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    let ownCalled = 0;
    let geoOptions;
    const rows = await searchNearbyCrossBrand({
      lat: 31.2,
      lng: 121.4,
      city: '上海',
      cityCode: 'SHA',
      providerId: 'ctrip',
      providerHotelId: '132615689',
      hotelId: 'ctrip:132615689',
    }, {
      searchNearby: async () => {
        ownCalled += 1;
        return [{ hotelId: 'ctrip-near', providerId: 'ctrip', name: '携程附近店' }];
      },
      searchGeoHotels: async (_lat, _lng, _city, options) => {
        geoOptions = options;
        return { results: [
          { hotelId: 'jinjiang:jj-near', providerId: 'jinjiang', name: '锦江附近店' },
          { hotelId: 'huazhu:hz-near', providerId: 'huazhu', name: '华住附近店' },
        ] };
      },
    });
    assert.equal(ownCalled, 0, 'own 路不得打携程（零携程增量）');
    assert.deepEqual(rows.map((r) => r.hotelId), ['jinjiang:jj-near', 'huazhu:hz-near']);
    assert.deepEqual(geoOptions.providerIds, ['jinjiang', 'huazhu']);
  });

  it('②-4：合并结果统一半径过滤——超出 radiusKm 裁掉、distance 不可知（null）保留', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    const rows = await searchNearbyCrossBrand({
      lat: 31.2,
      lng: 121.4,
      radiusKm: 10,
      city: '上海',
      providerId: 'jinjiang',
    }, {
      searchNearby: async () => [
        { hotelId: 'jj-near', providerId: 'jinjiang', name: '近店', distance: 5000 },
        { hotelId: 'jj-far', providerId: 'jinjiang', name: 'own路远店', distance: 15000 },
      ],
      searchGeoHotels: async () => ({ results: [
        { hotelId: 'huazhu:hz-null', providerId: 'huazhu', name: '无距店' },
        { hotelId: 'huazhu:hz-far', providerId: 'huazhu', name: 'geo远店', distance: 12000 },
        { hotelId: 'huazhu:hz-ok', providerId: 'huazhu', name: 'geo近店', distance: 9000 },
      ] }),
    });
    assert.deepEqual(
      rows.map((r) => r.hotelId),
      ['jj-near', 'huazhu:hz-null', 'huazhu:hz-ok'],
      '超 10km 裁掉（own/geo 两路同口径），distance null 保留',
    );
  });

  it('华住本店刷新时仍通过 geo 搜索获取华住候选，不受参考店推荐结果限制', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    const { normalizeNearbyCandidateRows } = await import('../src/services/nearbyContext.mjs');
    let geoOptions;
    const rows = await searchNearbyCrossBrand({
      lat: 34.75,
      lng: 113.62,
      city: '郑州',
      providerId: 'huazhu',
      providerHotelId: 'hz-main',
      hotelId: 'huazhu:hz-main',
    }, {
      searchNearby: async () => Array.from({ length: 3 }, (_, index) => ({
        hotelId: `huazhu:recommend-${index}`,
        providerId: 'huazhu',
        name: `华住推荐${index}`,
      })),
      searchGeoHotels: async (_lat, _lng, _city, options) => {
        geoOptions = options;
        return { results: Array.from({ length: 10 }, (_, index) => ({
          hotelId: `huazhu:poi-${index}`,
          providerId: 'huazhu',
          name: `华住POI候选${index}`,
        })) };
      },
    });
    assert.deepEqual(geoOptions.providerIds, ['jinjiang', 'huazhu']);
    const candidates = normalizeNearbyCandidateRows(rows, 'huazhu:hz-main');
    assert.equal(candidates.filter((row) => row.providerId === 'huazhu').length, 10);
    assert.ok(candidates.some((row) => row.hotelId === 'huazhu:poi-0'));
  });

  it('C: 缺少 city 和 cityCode 时不得静默跳过跨品牌检索', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    let geoCalls = 0;
    await searchNearbyCrossBrand({
      lat: 31.2,
      lng: 121.4,
      providerId: 'jinjiang',
      hotelId: 'jj-main',
    }, {
      searchNearby: async () => [],
      searchGeoHotels: async () => {
        geoCalls += 1;
        return { results: [{ hotelId: 'huazhu:hz-near', providerId: 'huazhu', name: '华住附近店' }] };
      },
    });
    assert.equal(geoCalls, 1, '跨品牌搜索应使用坐标进行 POI 搜索，不依赖 city 文本或 cityCode');
  });

  it('当某一路 provider 失败时仍返回另一路候选', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    const rows = await searchNearbyCrossBrand({
      lat: 31.2,
      lng: 121.4,
      city: '郑州',
      providerId: 'jinjiang',
    }, {
      searchNearby: async () => { throw new Error('jinjiang unavailable'); },
      searchGeoHotels: async () => ({ results: [{ hotelId: 'huazhu:hz-near', providerId: 'huazhu', name: '华住附近店' }] }),
    });
    assert.deepEqual(rows.map((row) => row.hotelId), ['huazhu:hz-near']);
  });

  it('当所有 provider 均失败时向上抛错，不伪装成空候选成功', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    await assert.rejects(searchNearbyCrossBrand({
      lat: 31.2,
      lng: 121.4,
      city: '郑州',
      providerId: 'jinjiang',
    }, {
      searchNearby: async () => { throw new Error('jinjiang unavailable'); },
      searchGeoHotels: async () => { throw new Error('huazhu unavailable'); },
    }), /所有酒店 provider 搜索均失败/);
  });

  it('D: hotels.mjs 两个竞争圈入口改走 searchNearbyCrossBrand，不再直接 searchNearby 锁单品牌', () => {
    for (const [label, decl] of [
      ['GET 刷新候选', "router.get('/monitor/:hotelId/competitors'"],
      ['POST 添加酒店初始候选', "router.post('/monitor'"],
    ]) {
      const slice = extractRoute(hotelsRoute, decl);
      assert.ok(slice.includes('searchNearbyCrossBrand('), `${label} 应调用 searchNearbyCrossBrand`);
      assert.equal(extractCalls(slice, 'searchNearby').length, 0,
        `${label} 必须走 searchNearbyCrossBrand，不能直接走单品牌 searchNearby`);
    }
  });

  it('E: scrapeService 补采 fallback 同样改走 searchNearbyCrossBrand', () => {
    assert.ok(scrapeSrc.includes('searchNearbyCrossBrand('), '补采 fallback 应调用 searchNearbyCrossBrand');
    assert.equal(extractCalls(scrapeSrc, 'searchNearby').length, 0,
      '补采 fallback 必须走 searchNearbyCrossBrand，不能直接走单品牌 searchNearby');
  });

  it('华住真实 geo provider 使用华住城市解析结果，而不是跨来源 cityCode', async () => {
    const axiosModule = await import('axios');
    const axios = axiosModule.default;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const requests = [];
    axios.get = async (url, config) => {
      requests.push({ method: 'GET', url, config });
      return { data: { content: { cityId: 'hz-city-1001', cityName: '郑州' } } };
    };
    axios.post = async (url, payload, options) => {
      requests.push({ method: 'POST', url, config: payload, options });
      const hotels = payload.pageNo === 1 ? [{
        hotelId: 'hz-real-1',
        hotelName: '华住真实候选酒店',
        cityName: '郑州',
        latitude: 34.75,
        longitude: 113.62,
      }] : [];
      return { data: { content: { hotels, totalCount: 1 } } };
    };
    try {
      const { huazhuProvider } = await import('../src/services/scrapeProviders/huazhuProvider.mjs');
      const rows = await huazhuProvider.searchGeoHotels(34.75, 113.62, 3, '郑州', { limit: 10, pageSize: 20 });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].hotelId, 'huazhu:hz-real-1');
      const searchRequest = requests.find((request) => request.method === 'POST');
      assert.match(searchRequest.url, /hotels\/hotel\/getHotelList$/);
      assert.equal(searchRequest.config.cityId, 'hz-city-1001');
      assert.deepEqual(searchRequest.config.searchDicts, [{ key: 'Poi', value: '34.75,113.62', name: '用户位置' }]);
      // 2026-11-03 晚定案：微扰动升级为多环网格（中心 + 0.5/2/5km 三环八方向，25 点）；每点返回同一行，去重后仍 1 家，25 点跑满
      assert.equal(requests.filter((request) => request.method === 'POST').length, 25);
    } finally {
      axios.get = originalGet;
      axios.post = originalPost;
    }
  });

  it('生产跨品牌搜索链通过 registry 调用真实华住 geo provider 并返回候选', async () => {
    const axiosModule = await import('axios');
    const axios = axiosModule.default;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const requests = [];
    axios.get = async (url, config) => {
      requests.push({ method: 'GET', url, config });
      return { data: { content: { cityId: 'hz-city-1001', cityName: '郑州' } } };
    };
    axios.post = async (url, payload) => {
      requests.push({ method: 'POST', url, payload });
      const hotels = payload.pageNo === 1 ? [{
        hotelId: 'hz-real-2',
        hotelName: '华住链路候选酒店',
        cityName: '郑州',
        latitude: 34.75,
        longitude: 113.62,
      }] : [];
      return { data: { content: { hotels, totalCount: 1 } } };
    };
    try {
      const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
      const rows = await searchNearbyCrossBrand({
        lat: 34.75,
        lng: 113.62,
        city: '郑州',
        cityCode: 'JINJIANG-CODE',
        providerId: 'jinjiang',
      }, {
        searchNearby: async () => [],
      });
      const huazhuRows = rows.filter((row) => row.providerId === 'huazhu');
      assert.equal(huazhuRows.length, 1);
      assert.equal(huazhuRows[0].hotelId, 'huazhu:hz-real-2');
      const searchRequest = requests.find((request) => request.method === 'POST');
      assert.equal(searchRequest.payload.cityId, 'hz-city-1001');
      assert.deepEqual(searchRequest.payload.searchDicts, [{ key: 'Poi', value: '34.75,113.62', name: '用户位置' }]);
      // 2026-11-03 晚定案：多环网格（25 点，API 忽略 pageNo 且单点钳 10 行）——首点必为中心坐标，全部 pageNo=1
      const poiRequests = requests.filter((request) => request.method === 'POST');
      assert.equal(poiRequests.length, 25, '多环网格应发 25 次探测（除非提前凑满 limit）');
      assert.deepEqual(poiRequests.map((request) => request.payload.pageNo), Array.from({ length: 25 }, () => 1), '不再依赖翻页，全部 pageNo=1');
      assert.equal(poiRequests[0].payload.searchDicts[0].value, '34.75,113.62', '首点=原始坐标');
    } finally {
      axios.get = originalGet;
      axios.post = originalPost;
    }
  });

  it('华住 geo provider 扰动网格：去重汇总候选，凑满 limit 提前停', async () => {
    const axiosModule = await import('axios');
    const axios = axiosModule.default;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const requests = [];
    axios.get = async () => ({ data: { content: { cityId: 'hz-city-1001', cityName: '郑州' } } });
    // 每个探测点返回同一家（去重后只余 1 家）→ 网格跑满 25 点
    axios.post = async (url, payload) => {
      requests.push({ url, payload });
      return { data: { content: { hotels: [{
        hotelId: 'hz-grid-1',
        hotelName: '华住网格候选酒店',
        cityName: '郑州',
        latitude: 34.75,
        longitude: 113.62,
      }], totalCount: 1 } } };
    };
    try {
      const { huazhuProvider } = await import('../src/services/scrapeProviders/huazhuProvider.mjs');
      const rows = await huazhuProvider.searchGeoHotels(34.75, 113.62, 10, '郑州', { limit: 10 });
      assert.equal(rows.length, 1, '重复行去重后只余 1 家');
      assert.equal(requests.length, 25, '未凑满 limit，多环网格跑满 25 点');
    } finally {
      axios.get = originalGet;
      axios.post = originalPost;
    }
  });

  it('候选集合按品牌分别最多保留 10 家，不让一个品牌挤占另一个品牌', async () => {
    const { normalizeNearbyCandidateRows } = await import('../src/services/nearbyContext.mjs');
    const rows = [
      ...Array.from({ length: 12 }, (_, index) => ({ hotelId: `JJ${index}`, providerId: 'jinjiang', name: `锦江${index}` })),
      ...Array.from({ length: 12 }, (_, index) => ({ hotelId: `huazhu:HZ${index}`, providerId: 'huazhu', name: `华住${index}` })),    ];
    const candidates = normalizeNearbyCandidateRows(rows, 'my-hotel');
    assert.equal(candidates.filter((row) => row.providerId === 'jinjiang').length, 10);
    assert.equal(candidates.filter((row) => row.providerId === 'huazhu').length, 10);
  });

  it('跨品牌 geo 搜索范围默认扩展到 10 公里', async () => {
    const { searchNearbyCrossBrand } = await import('../src/services/geoHotelSearch.mjs');
    let geoOptions;
    await searchNearbyCrossBrand({ lat: 34.75, lng: 113.62, city: '郑州', providerId: 'jinjiang' }, {
      searchNearby: async () => [],
      searchGeoHotels: async (_lat, _lng, _city, options) => {
        geoOptions = options;
        return { results: [] };
      },
    });
    assert.equal(geoOptions.radiusKm, 10);
  });

  it('F: 跨品牌实现必须显式传 providerIds（否则受 SCRAPE_SEARCH_PROVIDERS 环境影响而静默失效）', () => {
    const fn = geoSearchSrc.match(/export async function searchNearbyCrossBrand[\s\S]*?\n}/)?.[0] || '';
    assert.ok(fn, 'searchNearbyCrossBrand 应存在');
    assert.ok(/providerIds:\s*geoProviderIds/.test(fn), 'geo 检索必须显式查询锦江和华住');
    assert.ok(/const geoProviderIds = CROSS_BRAND_PROVIDER_IDS/.test(fn), '本店无论属于哪个品牌，都必须调用双品牌 geo 检索');
    const huazhuSrc = readFileSync(new URL('../src/services/scrapeProviders/huazhuProvider.mjs', import.meta.url), 'utf8');
    const huazhuGeoFn = huazhuSrc.match(/async searchGeoHotels\([\s\S]*?\n  },/)?.[0] || '';
    assert.ok(huazhuGeoFn.includes('if (!safeCity) return []'), '华住 geo 搜索缺城市名称时应安全返回');
  });
});

// ③ provider-generic 收口：分组/计数不再硬编码两品牌，按行内 providerId 动态生成；
// results 平铺保留，grouped/counts 向后兼容（仅两品牌时输出旧契约形状）。
describe('③ buildGeoHotelSearchResponse 动态分组', () => {
  it('grouped/counts 按行内 providerId 动态生成，results 平铺保留', async () => {
    const { buildGeoHotelSearchResponse } = await import('../src/services/geoHotelSearch.mjs');
    // 用真实注册的第三品牌 ctrip 验证（未注册 id 会被 normalizeProviderId 归一化，不入分组测试范围）
    const res = buildGeoHotelSearchResponse([
      { hotelId: 'jinjiang:J1', name: '锦江A', providerId: 'jinjiang', distance: 100 },
      { hotelId: 'huazhu:H1', name: '华住B', providerId: 'huazhu', distance: 200 },
      { hotelId: 'ctrip:C1', name: '携程C', providerId: 'ctrip', distance: 300 },
    ]);
    assert.equal(res.results.length, 3, 'results 平铺保留全部行');
    assert.equal(res.grouped.ctrip?.length, 1, '第三品牌也能分组（不再硬编码）');
    assert.equal(res.counts.ctrip, 1, 'counts 按品牌动态计数');
    assert.equal(res.grouped.jinjiang?.length, 1);
    assert.equal(res.counts.huazhu, 1);
  });

  it('仅两品牌时与旧契约形状一致（向后兼容）', async () => {
    const { buildGeoHotelSearchResponse } = await import('../src/services/geoHotelSearch.mjs');
    const res = buildGeoHotelSearchResponse([
      { hotelId: 'jinjiang:J1', name: '锦江A', providerId: 'jinjiang', distance: 100 },
      { hotelId: 'huazhu:H1', name: '华住B', providerId: 'huazhu', distance: 200 },
    ]);
    assert.equal(res.grouped.jinjiang.length, 1);
    assert.equal(res.grouped.huazhu.length, 1);
    assert.equal(res.counts.jinjiang, 1);
    assert.equal(res.counts.huazhu, 1);
    assert.equal(res.counts.total, 2);
  });
});
