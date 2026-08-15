import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import legacyOrderRouter from '../src/routes/orders.mjs';
import Order from '../src/models/Order.mjs';

function getRouteHandler(router, path, method, stackIndex = 1) {
  const layer = (router?.stack || []).find(
    (item) => item?.route?.path === path && item.route.methods?.[method] === true
  );
  return layer?.route?.stack?.[stackIndex]?.handle;
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe('legacy order compatibility routes', () => {
  it('keeps GET /api/orders as a read-only legacy listing with a migration hint', async () => {
    const handler = getRouteHandler(legacyOrderRouter, '/', 'get', 1);
    assert.ok(handler);

    const originalCount = Order.countDocuments;
    const originalFind = Order.find;
    try {
      Order.countDocuments = async () => 1;
      Order.find = () => ({
        sort() { return this; },
        skip() { return this; },
        limit() { return Promise.resolve([{ orderId: 'HR_TEST_1', status: 'paid' }]); },
      });

      const res = createMockRes();
      await handler({ query: {}, user: { _id: 'u1' } }, res, (err) => { throw err; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.legacyMode, true);
      assert.equal(res.body.cashDirectPurchaseDisabled, true);
      assert.match(String(res.body.message || ''), /积分/);
      assert.equal(Array.isArray(res.body.orders), true);
    } finally {
      Order.countDocuments = originalCount;
      Order.find = originalFind;
    }
  });

  it('returns 410 for new legacy cash-order creation attempts', async () => {
    const handler = getRouteHandler(legacyOrderRouter, '/create', 'post', 1);
    assert.ok(handler);

    const res = createMockRes();
    await handler({ body: { plan: 'pro', months: 1 }, user: { _id: 'u1' } }, res, (err) => { throw err; });

    assert.equal(res.statusCode, 410);
    assert.equal(res.body.legacyMode, true);
    assert.equal(res.body.cashDirectPurchaseDisabled, true);
    assert.match(String(res.body.error || ''), /积分/);
  });
});
