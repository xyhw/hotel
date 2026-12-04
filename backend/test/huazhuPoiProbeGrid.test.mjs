// 华住 geo 搜索探测网格增强守护（历史沿革）
//
// 第 1 轮（2026-11-03 上午）：单点 10 家硬截断 → 3x3 微扰动（±500m），郑州高新区 6→10 家（10km 内）。
// 第 2 轮（2026-11-03 晚，定案）：确认 pageNo/pageSize/areaCode/keyword 全部被服务端忽略，
//   唯一能改变结果集的入参是探测坐标 → 升级为多环网格（中心 + 0.5/2/5km 三环八方向，共 25 点），
//   实测 25 点分批并发 1794ms / 0 失败 / 去重 35 家 / 10km 内 6→14 家。
// 本文件守护「向后兼容别名 buildPoiProbePoints」仍指向多环实现（旧调用点不炸）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildPoiProbePoints, buildMultiRingProbePoints } from '../src/services/scrapeProviders/huazhuProvider.mjs';

describe('华住 POI 探测网格 buildPoiProbePoints（兼容别名）', () => {
  it('别名与 buildMultiRingProbePoints 同源，产出多环 25 点', () => {
    const points = buildPoiProbePoints(34.8047, 113.5330);
    assert.equal(points.length, 25);
    assert.deepEqual(points, buildMultiRingProbePoints(34.8047, 113.5330));
    // 首点必为原始坐标（近距离精度保障）
    assert.deepEqual(points[0], [34.8047, 113.5330]);
    // 点无重复
    const unique = new Set(points.map(([lat, lng]) => `${lat},${lng}`));
    assert.equal(unique.size, points.length);
  });

  it('非法坐标不抛错', () => {
    assert.ok(Array.isArray(buildPoiProbePoints(null, null)));
  });
});
