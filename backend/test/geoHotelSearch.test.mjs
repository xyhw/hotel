import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGeoHotelSearchResponse,
  normalizeGeoHotelRow,
  sortGeoHotelRows,
} from '../src/services/geoHotelSearch.mjs';

describe('geo hotel search helpers', () => {
  it('recalculates distance from coordinates when row lat/lng are available', () => {
    const row = normalizeGeoHotelRow({
      hotelId: 'huazhu:1',
      providerId: 'huazhu',
      providerHotelId: '1',
      name: '测试华住店',
      lat: 31.2314,
      lng: 121.4737,
      distance: 999999,
    }, {
      lat: 31.2304,
      lng: 121.4737,
    });

    assert.equal(row.providerLabel, '华住');
    assert.ok(Number(row.distance) > 0);
    assert.notEqual(row.distance, 999999);
  });

  it('sorts merged provider rows by distance ascending', () => {
    const sorted = sortGeoHotelRows([
      { hotelId: 'b', providerId: 'huazhu', name: 'B', distance: 1800 },
      { hotelId: 'a', providerId: 'jinjiang', name: 'A', distance: 600 },
      { hotelId: 'c', providerId: 'jinjiang', name: 'C', distance: 1200 },
    ]);

    assert.deepEqual(sorted.map((row) => row.hotelId), ['a', 'c', 'b']);
  });

  it('builds grouped response for jinjiang and huazhu rows', () => {
    const response = buildGeoHotelSearchResponse([
      {
        hotelId: 'JJ1',
        providerId: 'jinjiang',
        providerHotelId: 'JJ1',
        name: '锦江店',
        lat: 31.2308,
        lng: 121.4737,
      },
      {
        hotelId: 'huazhu:HZ1',
        providerId: 'huazhu',
        providerHotelId: 'HZ1',
        name: '华住店',
        lat: 31.2314,
        lng: 121.4737,
      },
    ], {
      lat: 31.2304,
      lng: 121.4737,
      city: '上海',
      cityCode: '310100',
      radiusKm: 5,
    });

    assert.equal(response.location.city, '上海');
    assert.equal(response.counts.jinjiang, 1);
    assert.equal(response.counts.huazhu, 1);
    assert.equal(response.results.length, 2);
    assert.ok(Array.isArray(response.grouped.jinjiang));
    assert.ok(Array.isArray(response.grouped.huazhu));
  });
});
