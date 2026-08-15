import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeJinjiangDistanceMeters,
  normalizeProviderDistanceMeters,
} from '../src/services/providerDistance.mjs';
import { buildMonitorNearbyItem } from '../src/routes/monitor.mjs';

describe('provider distance normalization', () => {
  it('treats jinjiang decimal distances as kilometers and converts to meters', () => {
    assert.equal(normalizeJinjiangDistanceMeters(0.6), 600);
    assert.equal(normalizeJinjiangDistanceMeters(2.2), 2200);
    assert.equal(normalizeJinjiangDistanceMeters('4'), 4000);
  });

  it('keeps huazhu distances in meters', () => {
    assert.equal(normalizeProviderDistanceMeters('huazhu', 600), 600);
    assert.equal(normalizeProviderDistanceMeters('huazhu', '2200'), 2200);
  });

  it('normalizes cached jinjiang nearby rows when building monitor detail payloads', () => {
    const nearby = buildMonitorNearbyItem(
      {
        hotelId: 'WYN4514502',
        name: '维也纳国际酒店（郑州方特只有河南海昌公园店）',
        distance: 2.2,
      },
      '2026-04-07T10:00:00.000Z'
    );

    assert.equal(nearby.providerId, 'jinjiang');
    assert.equal(nearby.distance, 2200);
  });
});
