// 「附近门店」华住兜底合并守护
//
// 背景（2026-11-03 真机反馈「华住被筛选」）：
//   华住 Poi geo 搜索 = 坐标→吸附最近商圈→该商圈前 10 家。位置落在华住未定义商圈的区域
//   （如郑州绿博大道方特一带）时，坐标被吸到 8-10km 外的郑州东站区，自家 0 米的店永远缺席。
// 修复：
//   daemon.searchNearbyHotels 在 API 结果之外，合并平台自有坐标库（MonitorList 有坐标的
//   华住/锦江店）兜底；合并后仍走 pickTopPerProvider（各 10 家、距离排序、去重）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mergeOwnCoordinateRows, pickTopPerProvider } from '../src/aibot/nearbyHotels.mjs';

describe('自有坐标库兜底合并 mergeOwnCoordinateRows', () => {
  it('API 缺席的近店（含 0 米自家店）被补进结果', () => {
    const apiRows = [
      { hotelId: 'huazhu:HZ1', providerId: 'huazhu', name: '汉庭郑州东站店', distance: 9788 },
    ];
    const ownRows = [
      { hotelId: 'huazhu:9026115', providerId: 'huazhu', name: '全季郑州绿博大道方特旅游度假区酒店', lat: 34.759924, lng: 113.890549 },
      { hotelId: 'huazhu:HZ1', providerId: 'huazhu', name: '汉庭郑州东站店', lat: 34.7, lng: 113.8 },
    ];
    const merged = mergeOwnCoordinateRows(apiRows, ownRows, { lat: 34.759924, lng: 113.890549 });
    const picked = pickTopPerProvider(merged);
    const top = picked[0];
    assert.equal(top.hotelId, 'huazhu:9026115', '0 米自家店应排最前');
    assert.equal(top.distance, 0);
    assert.equal(merged.filter((r) => r.source === 'own').length, 1, '重复店（API 已有）不重复合并');
    assert.equal(merged.length, 2);
  });

  it('自有行带 distance 标记来源，超出范围的坐标被剔除', () => {
    const ownRows = [
      { hotelId: 'hz-near', providerId: 'huazhu', name: '近店', lat: 34.76, lng: 113.89 },
      { hotelId: 'hz-far', providerId: 'huazhu', name: '远店', lat: 34.5, lng: 113.3 }, // ~60km
    ];
    const merged = mergeOwnCoordinateRows([], ownRows, { lat: 34.759924, lng: 113.890549 }, { radiusKm: 10 });
    assert.deepEqual(merged.map((r) => r.hotelId), ['hz-near']);
    assert.equal(merged[0].source, 'own');
  });

  it('无坐标的自有行与携程行不进结果', () => {
    const ownRows = [
      { hotelId: 'ctrip:1', providerId: 'ctrip', name: '携程店', lat: 34.76, lng: 113.89 },
      { hotelId: 'hz-nocoord', providerId: 'huazhu', name: '无坐标华住店' },
    ];
    const merged = mergeOwnCoordinateRows([], ownRows, { lat: 34.759924, lng: 113.890549 });
    assert.equal(merged.length, 0);
  });
});
