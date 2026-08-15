import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMetricValue,
  formatAlertMetricValue,
  resolveAlertType,
} from '../src/services/alertService.mjs';

describe('alert service helpers', () => {
  it('maps alert metrics to semantic alert types', () => {
    assert.equal(resolveAlertType('price_change_pct'), 'price_change');
    assert.equal(resolveAlertType('sold_out_rate'), 'sold_out');
    assert.equal(resolveAlertType('consecutive_soldout_3d'), 'sold_out');
    assert.equal(resolveAlertType('low_stock_count'), 'stock_low');
    assert.equal(resolveAlertType('min_stock'), 'stock_low');
    assert.equal(resolveAlertType('weekend_surge_pct'), 'weekend_surge');
    assert.equal(resolveAlertType('min_price'), 'custom');
  });

  it('formats percentage metrics without scaling them twice', () => {
    assert.equal(formatAlertMetricValue('price_change_pct', 12.3456), '12.35%');
    assert.equal(formatAlertMetricValue('sold_out_rate', 90), '90%');
    assert.equal(formatAlertMetricValue('weekend_surge_pct', -7.5), '-7.5%');
    assert.equal(formatAlertMetricValue('low_stock_count', 2), '2');
    assert.equal(formatAlertMetricValue('min_price', 388), '388');
  });

  describe('consecutive_soldout_3d metric', () => {
    it('triggers when latest + recent3 all have soldOutRate >= 90', () => {
      const latest = { date: '2026-04-10', soldOutRate: 95 };
      const recent3 = [
        { date: '2026-04-09', soldOutRate: 92 },
        { date: '2026-04-08', soldOutRate: 91 },
        { date: '2026-04-07', soldOutRate: 88 },
      ];
      assert.equal(buildMetricValue('consecutive_soldout_3d', { latest, prev: null, recent3 }), 1);
    });

    it('does not trigger when one day below threshold', () => {
      const latest = { date: '2026-04-10', soldOutRate: 95 };
      const recent3 = [
        { date: '2026-04-09', soldOutRate: 80 },
        { date: '2026-04-08', soldOutRate: 91 },
      ];
      assert.equal(buildMetricValue('consecutive_soldout_3d', { latest, prev: null, recent3 }), 0);
    });

    it('returns 0 when fewer than 3 comparable days', () => {
      const latest = { date: '2026-04-10', soldOutRate: 95 };
      const recent3 = [{ date: '2026-04-09', soldOutRate: 92 }];
      assert.equal(buildMetricValue('consecutive_soldout_3d', { latest, prev: null, recent3 }), 0);
    });
  });
});
