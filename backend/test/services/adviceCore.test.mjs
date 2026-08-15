/**
 * adviceCore 单元测试
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  extractSignalsFromRecords,
  extractSignalsFromFuturePrices,
  buildRangeAdviceCore,
  buildPointAdviceCore,
} from '../../src/services/adviceCore.mjs';

describe('adviceCore', () => {
  describe('extractSignalsFromRecords', () => {
    it('应该从空记录中提取信号', () => {
      const result = extractSignalsFromRecords([]);
      assert.strictEqual(result.avgPrice, 0);
      assert.strictEqual(result.soldOutAvg, 0);
      assert.strictEqual(result.delta, 0);
      assert.strictEqual(result.roomSpread, 0);
      assert.strictEqual(result.volatility, 0);
      assert.strictEqual(result.gapVsNearby, 0);
      assert.strictEqual(result.nearbyAvg, 0);
      assert.strictEqual(result.sampleCount, 0);
    });

    it('应该从单条记录中提取信号', () => {
      const records = [
        {
          minPrice: 100,
          soldOutRate: 50,
          rooms: [
            { minPrice: 80 },
            { minPrice: 120 },
          ],
          nearby: [
            { minPrice: 90 },
            { minPrice: 110 },
          ],
        },
      ];
      const result = extractSignalsFromRecords(records);
      assert.strictEqual(result.avgPrice, 100);
      assert.strictEqual(result.soldOutAvg, 50);
      assert.strictEqual(result.roomSpread, 50);
      assert.strictEqual(result.nearbyAvg, 100);
    });

    it('应该从多条记录中提取信号', () => {
      const records = [
        { minPrice: 100, soldOutRate: 50 },
        { minPrice: 110, soldOutRate: 60 },
        { minPrice: 120, soldOutRate: 70 },
      ];
      const result = extractSignalsFromRecords(records);
      assert.strictEqual(result.avgPrice, 110);
      assert.strictEqual(result.soldOutAvg, 60);
      assert.strictEqual(result.delta, 20);
    });

    it('应该计算波动率', () => {
      const records = [
        { minPrice: 100 },
        { minPrice: 110 },
        { minPrice: 120 },
      ];
      const result = extractSignalsFromRecords(records);
      assert.ok(result.volatility > 0);
    });

    it('应该计算房型价差', () => {
      const records = [
        {
          minPrice: 100,
          rooms: [
            { minPrice: 80 },
            { minPrice: 120 },
          ],
        },
      ];
      const result = extractSignalsFromRecords(records);
      assert.ok(result.roomSpread > 0);
    });
  });

  describe('extractSignalsFromFuturePrices', () => {
    it('应该从空 futurePrices 中提取信号', () => {
      const result = extractSignalsFromFuturePrices([]);
      assert.strictEqual(result.avgPrice, 0);
      assert.strictEqual(result.futureSoldOutAvg, null);
      assert.strictEqual(result.weekendPremium, 0);
    });

    it('应该从 futurePrices 中提取信号', () => {
      const futurePrices = [
        {
          date: '2026-04-06',
          avgPrice: 100,
          totalAvailableRooms: 50,
          soldOutRate: 40,
          rooms: [
            { minPrice: 80 },
            { minPrice: 120 },
          ],
        },
        {
          date: '2026-04-07',
          avgPrice: 110,
          totalAvailableRooms: 40,
          soldOutRate: 50,
          rooms: [
            { minPrice: 90 },
            { minPrice: 130 },
          ],
        },
      ];
      const result = extractSignalsFromFuturePrices(futurePrices);
      assert.strictEqual(result.avgPrice, 105);
      assert.strictEqual(result.futureSoldOutAvg, 45);
      assert.strictEqual(result.futureStockAvg, 45);
    });

    it('应该计算周末溢价', () => {
      const futurePrices = [
        { date: '2026-04-05', avgPrice: 100 }, // 周六
        { date: '2026-04-06', avgPrice: 100 }, // 周日
        { date: '2026-04-07', avgPrice: 90 },  // 周一
        { date: '2026-04-08', avgPrice: 95 },  // 周二
      ];
      const result = extractSignalsFromFuturePrices(futurePrices);
      assert.ok(result.weekendPremium > 0);
    });

    it('应该计算库存变化率', () => {
      const futurePrices = [
        { date: '2026-04-06', avgPrice: 100, totalAvailableRooms: 50 },
        { date: '2026-04-07', avgPrice: 110, totalAvailableRooms: 40 },
        { date: '2026-04-08', avgPrice: 120, totalAvailableRooms: 30 },
      ];
      const result = extractSignalsFromFuturePrices(futurePrices);
      assert.ok(result.stockDropRate !== null);
      assert.ok(result.stockDropRate > 0);
    });
  });

  describe('buildRangeAdviceCore', () => {
    it('应该构建 future7d 建议', () => {
      const futurePrices = [
        { date: '2026-04-06', avgPrice: 100, totalAvailableRooms: 50, soldOutRate: 40 },
        { date: '2026-04-07', avgPrice: 110, totalAvailableRooms: 40, soldOutRate: 50 },
      ];
      const result = buildRangeAdviceCore('future7d', [], futurePrices);
      assert.ok(result.summary);
      assert.ok(result.trend);
      assert.ok(result.action);
      assert.ok(result.actionData);
      assert.strictEqual(result.scope, 'future7d');
    });

    it('应该处理空 futurePrices', () => {
      const result = buildRangeAdviceCore('future7d', [], []);
      assert.ok(result.summary);
      assert.ok(result.summary.includes('暂无'));
    });

    it('应该使用动态阈值', () => {
      const futurePrices = [
        { date: '2026-04-06', avgPrice: 100, totalAvailableRooms: 50, soldOutRate: 40 },
      ];
      const dynamicThresholds = {
        holdOrUpSoldOutAvg: 60,
        holdOrUpTightRate: 60,
        weekendPremiumUp: 10,
        gapVsNearbyUp: -10,
      };
      const result = buildRangeAdviceCore('future7d', [], futurePrices, dynamicThresholds);
      assert.ok(result.actionData);
    });
  });

  describe('buildPointAdviceCore', () => {
    it('应该构建 point 建议', () => {
      const record = {
        minPrice: 100,
        soldOutRate: 50,
        rooms: [
          { minPrice: 80, stock: 3 },
          { minPrice: 120, stock: 1 },
        ],
        nearby: [
          { minPrice: 90 },
          { minPrice: 110 },
        ],
      };
      const result = buildPointAdviceCore(record);
      assert.ok(result.summary);
      assert.ok(result.trend);
      assert.ok(result.action);
      assert.ok(result.actionData);
    });

    it('应该处理空记录', () => {
      const result = buildPointAdviceCore({});
      assert.ok(result.summary);
      assert.ok(result.summary.includes('暂无'));
    });

    it('应该使用动态阈值', () => {
      const record = {
        minPrice: 100,
        soldOutRate: 50,
        rooms: [
          { minPrice: 80, stock: 3 },
          { minPrice: 120, stock: 1 },
        ],
        nearby: [
          { minPrice: 90 },
          { minPrice: 110 },
        ],
      };
      const dynamicThresholds = {
        soldOutHold: 60,
        gapVsNearbyUp: -10,
        gapVsNearbyDown: 15,
      };
      const result = buildPointAdviceCore(record, dynamicThresholds);
      assert.ok(result.actionData);
    });
  });
});
