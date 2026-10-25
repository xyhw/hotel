// 锦江候选坐标提取修复（2026-10-25 真实响应实测）：
// - searchHotels 行有顶层 latitude/longitude，但 provider 映射读 lat/lng → 恒 null；
// - searchNearbyByLocation 行只有 mapInfo 双坐标系数组（mapType:0 高德系 / mapType:1 百度系），
//   provider 映射读 latitude/lat → 恒 null。
// 后果：锦江候选无坐标；把锦江候选加为「我的酒店」后该店竞争圈永远打不开。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { pickJinjiangCoord } from '../src/lib/jj-h5-api.mjs';

describe('锦江坐标提取 pickJinjiangCoord', () => {
  it('searchHotels 行：顶层 latitude/longitude（真实字段名）', () => {
    assert.deepEqual(
      pickJinjiangCoord({ latitude: 34.68, longitude: 112.47 }),
      { lat: 34.68, lng: 112.47 },
    );
  });

  it('searchNearby 行：mapInfo 数组，mapType:0 优先（高德系）', () => {
    assert.deepEqual(
      pickJinjiangCoord({
        mapInfo: [
          { lat: 34.6198, lng: 112.4516, mapType: 0 },
          { lat: 34.6135, lng: 112.4452, mapType: 1 },
        ],
      }),
      { lat: 34.6198, lng: 112.4516 },
    );
  });

  it('mapInfo 乱序时仍取 mapType:0', () => {
    assert.deepEqual(
      pickJinjiangCoord({
        mapInfo: [
          { lat: 1, lng: 2, mapType: 1 },
          { lat: 34.5, lng: 112.5, mapType: 0 },
        ],
      }),
      { lat: 34.5, lng: 112.5 },
    );
  });

  it('顶层字段优先于 mapInfo', () => {
    assert.deepEqual(
      pickJinjiangCoord({ latitude: 34.7, longitude: 112.4, mapInfo: [{ lat: 1, lng: 2, mapType: 0 }] }),
      { lat: 34.7, lng: 112.4 },
    );
  });

  it('仅 lat/lng 短键也可作顶层回退（存量兼容）', () => {
    assert.deepEqual(
      pickJinjiangCoord({ lat: 34.1, lng: 112.2 }),
      { lat: 34.1, lng: 112.2 },
    );
  });

  it('无坐标 → null，不误判为 0', () => {
    assert.deepEqual(pickJinjiangCoord({}), { lat: null, lng: null });
    assert.deepEqual(pickJinjiangCoord(null), { lat: null, lng: null });
    assert.deepEqual(pickJinjiangCoord({ mapInfo: [] }), { lat: null, lng: null });
    assert.deepEqual(pickJinjiangCoord({ latitude: null, longitude: '' }), { lat: null, lng: null });
  });

  it('字符串数字可解析', () => {
    assert.deepEqual(
      pickJinjiangCoord({ latitude: '34.6', longitude: '112.4' }),
      { lat: 34.6, lng: 112.4 },
    );
  });
});

describe('锦江两处映射接入（源码契约）', () => {
  const src = readFileSync(new URL('../src/services/scrapeProviders/jinjiangProvider.mjs', import.meta.url), 'utf8');

  it('searchHotels/searchNearby 映射均走 pickJinjiangCoord', () => {
    const uses = (src.match(/pickJinjiangCoord\(hotel\)/g) || []).length;
    assert.ok(uses >= 2, `两处映射均须接入，实际 ${uses} 处`);
  });

  it('不再直接读错误字段名（lat/lng 短键顶层读取清除）', () => {
    assert.ok(!/lat: hotel\.lat \|\| null/.test(src), 'searchHotels 映射不得只读 hotel.lat');
    assert.ok(!/lat: hotel\.latitude \|\| hotel\.lat \|\| null/.test(src), 'searchNearby 映射须走统一提取');
  });
});
