import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveCityFromCoords, loadChinaCities } from '../src/utils/geoCityResolver.mjs';
import { searchGeoHotels } from '../src/services/geoHotelSearch.mjs';

describe('geoCityResolver 坐标反查城市', () => {
  it('正确加载中国地级市坐标库', () => {
    const cities = loadChinaCities();
    assert.ok(Array.isArray(cities));
    assert.ok(cities.length >= 300, `城市数量应大于等于300，实际: ${cities.length}`);
    const zz = cities.find((c) => c.name === '郑州');
    assert.ok(zz, '城市库必须包含郑州');
    assert.equal(zz.adcode, '410100');
  });

  it('郑州坐标 (34.7599, 113.8905) 反查返回郑州', () => {
    const res = resolveCityFromCoords(34.7599, 113.8905);
    assert.ok(res);
    assert.equal(res.cityName, '郑州');
    assert.equal(res.adcode, '410100');
    assert.ok(res.distanceMeters < 50000, '距郑州中心距离应在50km内');
  });

  it('平顶山坐标 (33.7469, 113.3164) 反查返回平顶山', () => {
    const res = resolveCityFromCoords(33.7469, 113.3164);
    assert.ok(res);
    assert.equal(res.cityName, '平顶山');
    assert.equal(res.adcode, '410400');
  });

  it('上海坐标 (31.2304, 121.4737) 反查返回上海', () => {
    const res = resolveCityFromCoords(31.2304, 121.4737);
    assert.ok(res);
    assert.equal(res.cityName, '上海');
    assert.equal(res.adcode, '310000');
  });

  it('无效/境外坐标返回 null', () => {
    assert.equal(resolveCityFromCoords(null, null), null);
    assert.equal(resolveCityFromCoords('abc', 'def'), null);
    assert.equal(resolveCityFromCoords(0, 0), null, '大西洋坐标应返回 null');
    assert.equal(resolveCityFromCoords(51.5074, -0.1278), null, '伦敦坐标应返回 null');
  });
});

describe('searchGeoHotels 纯坐标（无需传 city）反查门店', () => {
  it('当 city 为空时，通过坐标自动反查出城市并成功搜出华住和锦江门店', async () => {
    // 注入 mock provider 验证反查与透传
    let huazhuCityReceived = null;
    let jinjiangCityReceived = null;

    const fakeHuazhu = {
      id: 'huazhu',
      searchGeoHotels: async (_lat, _lng, _radius, city) => {
        huazhuCityReceived = city;
        return [
          { hotelId: 'huazhu:hz1', providerId: 'huazhu', name: '全季郑州店', distance: 500, lat: 34.75, lng: 113.62 },
        ];
      },
    };
    const fakeJinjiang = {
      id: 'jinjiang',
      searchGeoHotels: async (_lat, _lng, _radius, city) => {
        jinjiangCityReceived = city;
        return [
          { hotelId: 'JJ1', providerId: 'jinjiang', name: '维也纳郑州店', distance: 800, lat: 34.76, lng: 113.63 },
        ];
      },
    };

    // 搜索郑州坐标 (34.75, 113.62)，不传 city ('')
    const res = await searchGeoHotels(34.75, 113.62, '', {
      providers: [fakeHuazhu, fakeJinjiang],
      radiusKm: 5,
    });

    assert.equal(huazhuCityReceived, '郑州', '华住应收到自动反查出的城市「郑州」');
    assert.equal(jinjiangCityReceived, '郑州', '锦江应收到自动反查出的城市「郑州」');
    assert.equal(res.location.city, '郑州', '返回 location.city 应为反查结果');
    assert.equal(res.results.length, 2, '应合并两个品牌的门店');
    assert.equal(res.counts.huazhu, 1);
    assert.equal(res.counts.jinjiang, 1);
  });
});

describe('GET /api/hotels/geo-search 纯坐标反查（路由源码守护）', () => {
  it('city/cityCode 均缺省时不再直接 400，而是坐标反查兜底', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');
    const start = src.indexOf("router.get('/geo-search'");
    assert.ok(start !== -1, '路由必须存在');
    const rest = src.slice(start);
    const slice = rest.slice(0, rest.search(/\nrouter\.(get|post|put|delete|patch)\(/) === -1 ? rest.length : rest.search(/\nrouter\.(get|post|put|delete|patch)\(/));
    assert.ok(slice.includes('resolveCityFromCoords('), 'geo-search 路由须调用 resolveCityFromCoords 做坐标反查兜底');
    assert.ok(!slice.includes("'请提供城市信息（city 或 cityCode）'"), '不得再因缺城市直接拒绝纯坐标请求');
  });
});
