// 华住多环探测网格守护
//
// 背景（2026-11-03 三次真机反馈后的定案）：
//   华住 getHotelList 的 Poi 搜索单次只返回 10 行，且 pageNo / pageSize / areaCode /
//   keyword / brand 等所有分片参数实测全部被服务端忽略。唯一能改变结果集的入参是
//   **探测坐标本身**。因此用多环网格（中心 + 0.5km / 2km / 5km 三环八方向）分片探测，
//   合并去重后可把可获取门店从单点 10 家提升到 35 家（10km 内 6 → 14 家）。
// 实测（郑州高新区 34.8047,113.5330）：25 点分批并发 1794ms、0 失败、35 家去重。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildMultiRingProbePoints, HZ_PROBE_RING_DEGREES } from '../src/services/scrapeProviders/huazhuProvider.mjs';

describe('华住多环探测网格 buildMultiRingProbePoints', () => {
  it('生成 25 个探测点：中心 + 三环(0.5/2/5km) 各八方向', () => {
    const points = buildMultiRingProbePoints(34.8047, 113.5330);
    assert.equal(points.length, 1 + HZ_PROBE_RING_DEGREES.length * 8);
    assert.equal(points.length, 25);
    // 首点必须是原始坐标（保证近距离精度）
    assert.deepEqual(points[0], [34.8047, 113.5330]);
  });

  it('所有探测点与原点偏移都在最大环(5km≙0.045度)以内', () => {
    const points = buildMultiRingProbePoints(34.8047, 113.5330);
    for (const [lat, lng] of points) {
      assert.ok(Math.abs(lat - 34.8047) <= 0.045 + 1e-9, `lat 偏移超限: ${lat}`);
      assert.ok(Math.abs(lng - 113.5330) <= 0.045 + 1e-9, `lng 偏移超限: ${lng}`);
    }
  });

  it('探测点无重复', () => {
    const points = buildMultiRingProbePoints(34.8047, 113.5330);
    const unique = new Set(points.map(([lat, lng]) => `${lat},${lng}`));
    assert.equal(unique.size, points.length);
  });

  it('单环环数可覆盖 0.5km 与 5km 两档（保证近店与远商圈都不漏）', () => {
    assert.ok(HZ_PROBE_RING_DEGREES.length >= 3, '至少三环');
    assert.ok(HZ_PROBE_RING_DEGREES[0] < 0.01, '第一环应是近距离(≈0.5km)');
    assert.ok(HZ_PROBE_RING_DEGREES.at(-1) >= 0.04, '最外环应达 5km 量级');
  });

  it('非法坐标返回退化网格（全为 0,0）且不抛错', () => {
    const pts = buildMultiRingProbePoints(null, null);
    assert.ok(Array.isArray(pts));
    assert.equal(pts.length, 1 + HZ_PROBE_RING_DEGREES.length * 8);
    for (const [lat, lng] of pts) {
      assert.equal(lat, 0);
      assert.equal(lng, 0);
    }
    assert.ok(Array.isArray(buildMultiRingProbePoints('abc', 'def')));
  });
});
