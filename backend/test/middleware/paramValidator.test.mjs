/**
 * 参数校验中间件测试
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { validateParam, validateParams, PARAM_BOUNDS } from '../../src/middleware/paramValidator.mjs';

describe('参数校验中间件', () => {
  describe('validateParam', () => {
    it('应该校验有效的数字参数', () => {
      const result = validateParam('soldOutHold', 50);
      assert.strictEqual(result.valid, true);
    });

    it('应该拒绝超出边界的数字参数', () => {
      const result = validateParam('soldOutHold', 150);
      assert.strictEqual(result.valid, false);
      assert.ok(result.error.includes('必须在 0 到 100 之间'));
    });

    it('应该拒绝低于边界的数字参数', () => {
      const result = validateParam('soldOutHold', -10);
      assert.strictEqual(result.valid, false);
      assert.ok(result.error.includes('必须在 0 到 100 之间'));
    });

    it('应该拒绝非数字参数', () => {
      const result = validateParam('soldOutHold', '50');
      assert.strictEqual(result.valid, false);
      assert.ok(result.error.includes('必须是数字'));
    });

    it('应该接受未定义的参数', () => {
      const result = validateParam('soldOutHold', undefined);
      assert.strictEqual(result.valid, true);
    });

    it('应该校验 gapVsNearbyUp 参数', () => {
      const result1 = validateParam('gapVsNearbyUp', -8);
      assert.strictEqual(result1.valid, true);

      const result2 = validateParam('gapVsNearbyUp', 10);
      assert.strictEqual(result2.valid, false);
      assert.ok(result2.error.includes('必须在 -100 到 0 之间'));
    });

    it('应该校验 gapVsNearbyDown 参数', () => {
      const result1 = validateParam('gapVsNearbyDown', 10);
      assert.strictEqual(result1.valid, true);

      const result2 = validateParam('gapVsNearbyDown', -10);
      assert.strictEqual(result2.valid, false);
      assert.ok(result2.error.includes('必须在 0 到 100 之间'));
    });
  });

  describe('validateParams', () => {
    it('应该校验多个参数', () => {
      const params = {
        soldOutHold: 50,
        gapVsNearbyUp: -8,
        gapVsNearbyDown: 10,
      };
      const paramNames = ['soldOutHold', 'gapVsNearbyUp', 'gapVsNearbyDown'];
      const result = validateParams(params, paramNames);
      assert.strictEqual(result.valid, true);
      assert.strictEqual(result.errors.length, 0);
    });

    it('应该收集所有错误', () => {
      const params = {
        soldOutHold: 150,
        gapVsNearbyUp: 10,
        gapVsNearbyDown: -10,
      };
      const paramNames = ['soldOutHold', 'gapVsNearbyUp', 'gapVsNearbyDown'];
      const result = validateParams(params, paramNames);
      assert.strictEqual(result.valid, false);
      assert.strictEqual(result.errors.length, 3);
    });

    it('应该只校验指定的参数', () => {
      const params = {
        soldOutHold: 50,
        gapVsNearbyUp: 10,
        gapVsNearbyDown: 10,
      };
      const paramNames = ['soldOutHold'];
      const result = validateParams(params, paramNames);
      assert.strictEqual(result.valid, true);
      assert.strictEqual(result.errors.length, 0);
    });
  });

  describe('PARAM_BOUNDS', () => {
    it('应该包含所有参数的边界定义', () => {
      assert.deepStrictEqual(PARAM_BOUNDS.soldOutHold, { min: 0, max: 100, type: 'number' });
      assert.deepStrictEqual(PARAM_BOUNDS.gapVsNearbyUp, { min: -100, max: 0, type: 'number' });
      assert.deepStrictEqual(PARAM_BOUNDS.gapVsNearbyDown, { min: 0, max: 100, type: 'number' });
      assert.deepStrictEqual(PARAM_BOUNDS.holdOrUpSoldOutAvg, { min: 0, max: 100, type: 'number' });
      assert.deepStrictEqual(PARAM_BOUNDS.holdOrUpTightRate, { min: 0, max: 100, type: 'number' });
      assert.deepStrictEqual(PARAM_BOUNDS.weekendPremiumUp, { min: 0, max: 100, type: 'number' });
    });
  });
});
