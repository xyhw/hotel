import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import creditRouter from '../src/routes/credits.mjs';
import CreditRechargeRequest from '../src/models/CreditRechargeRequest.mjs';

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

function mockFindResult(rows) {
  return {
    sort() { return this; },
    limit() { return this; },
    lean() { return Promise.resolve(rows); },
  };
}

describe('credit route flow', () => {
  it('creates a recharge request when no duplicate pending request exists', async () => {
    const handler = getRouteHandler(creditRouter, '/recharge-requests', 'post', 1);
    assert.ok(handler);

    const originalCount = CreditRechargeRequest.countDocuments;
    const originalCreate = CreditRechargeRequest.create;
    const originalFind = CreditRechargeRequest.find;

    try {
      CreditRechargeRequest.countDocuments = async () => 0;
      CreditRechargeRequest.create = async (payload) => ({
        _id: 'req_1',
        createdAt: new Date('2026-04-06T12:00:00Z'),
        ...payload,
      });
      CreditRechargeRequest.find = () => mockFindResult([
        {
          _id: 'req_1',
          requestNo: 'CR20260406120000ABC123',
          points: 200,
          channel: 'manual',
          status: 'pending',
          note: '线下转账',
          createdAt: new Date('2026-04-06T12:00:00Z'),
        },
      ]);

      const res = createMockRes();
      await handler({
        body: { points: 200, channel: 'manual', note: '线下转账' },
        user: { _id: 'u1' },
      }, res, (err) => { throw err; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
      assert.match(String(res.body.message || ''), /充值申请已提交/);
      assert.equal(Array.isArray(res.body.recentRechargeRequests), true);
      assert.equal(res.body.recentRechargeRequests[0]?.points, 200);
      assert.equal(res.body.recentRechargeRequests[0]?.channelName, '人工确认');
    } finally {
      CreditRechargeRequest.countDocuments = originalCount;
      CreditRechargeRequest.create = originalCreate;
      CreditRechargeRequest.find = originalFind;
    }
  });

  it('blocks duplicate pending recharge requests in a short window', async () => {
    const handler = getRouteHandler(creditRouter, '/recharge-requests', 'post', 1);
    assert.ok(handler);

    const originalCount = CreditRechargeRequest.countDocuments;
    try {
      CreditRechargeRequest.countDocuments = async () => 1;

      const res = createMockRes();
      await handler({
        body: { points: 500, channel: 'manual', note: '' },
        user: { _id: 'u1' },
      }, res, (err) => { throw err; });

      assert.equal(res.statusCode, 400);
      assert.match(String(res.body.error || ''), /相同充值申请已提交/);
    } finally {
      CreditRechargeRequest.countDocuments = originalCount;
    }
  });

  it('cancels a pending recharge request for the current user', async () => {
    const handler = getRouteHandler(creditRouter, '/recharge-requests/:id/cancel', 'post', 1);
    assert.ok(handler);

    const originalFindOne = CreditRechargeRequest.findOne;
    const originalFindByIdAndUpdate = CreditRechargeRequest.findByIdAndUpdate;
    const originalFind = CreditRechargeRequest.find;

    try {
      CreditRechargeRequest.findOne = () => ({
        lean: async () => ({
          _id: 'req_2',
          requestNo: 'CR20260406120100XYZ999',
          userId: 'u1',
          points: 500,
          status: 'pending',
          adminNote: '',
        }),
      });
      CreditRechargeRequest.findByIdAndUpdate = async () => ({ ok: true });
      CreditRechargeRequest.find = () => mockFindResult([
        {
          _id: 'req_2',
          requestNo: 'CR20260406120100XYZ999',
          points: 500,
          channel: 'manual',
          status: 'cancelled',
          note: '',
          adminNote: '',
          createdAt: new Date('2026-04-06T12:01:00Z'),
          processedAt: new Date('2026-04-06T12:05:00Z'),
        },
      ]);

      const res = createMockRes();
      await handler({
        params: { id: 'req_2' },
        user: { _id: 'u1' },
      }, res, (err) => { throw err; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
      assert.match(String(res.body.message || ''), /已取消/);
      assert.equal(res.body.recentRechargeRequests[0]?.status, 'cancelled');
      assert.equal(res.body.recentRechargeRequests[0]?.channelName, '人工确认');
    } finally {
      CreditRechargeRequest.findOne = originalFindOne;
      CreditRechargeRequest.findByIdAndUpdate = originalFindByIdAndUpdate;
      CreditRechargeRequest.find = originalFind;
    }
  });
});
