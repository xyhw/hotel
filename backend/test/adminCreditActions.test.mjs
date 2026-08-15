import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createAdminOperationsRouter } from '../src/routes/admin/operations.mjs';
import { createAdminUsersRouter } from '../src/routes/admin/users.mjs';
import User from '../src/models/User.mjs';
import CreditAccount from '../src/models/CreditAccount.mjs';
import CreditLedger from '../src/models/CreditLedger.mjs';
import CreditOrder from '../src/models/CreditOrder.mjs';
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

describe('admin credit actions', () => {
  it('requires adminNote when rejecting a recharge request', async () => {
    const handler = getRouteHandler(createAdminOperationsRouter(), '/credit-recharges/:id/review', 'post', 1);
    assert.ok(handler);

    const res = createMockRes();
    await handler({
      params: { id: 'req_1' },
      body: { action: 'reject', adminNote: '' },
      user: { _id: 'admin_1', role: 'admin' },
    }, res, (err) => { throw err; });

    assert.equal(res.statusCode, 400);
    assert.match(String(res.body.error || ''), /必须填写原因/);
  });

  it('approves a recharge request and credits the user account', async () => {
    const handler = getRouteHandler(createAdminOperationsRouter(), '/credit-recharges/:id/review', 'post', 1);
    assert.ok(handler);

    const originalFindById = CreditRechargeRequest.findById;
    const originalFindByIdAndUpdate = CreditRechargeRequest.findByIdAndUpdate;
    const originalAccountUpdate = CreditAccount.findOneAndUpdate;
    const originalLedgerCreate = CreditLedger.create;

    const updates = [];

    try {
      CreditRechargeRequest.findById = () => ({
        lean: async () => ({
          _id: 'req_approve_1',
          requestNo: 'CR20260406150000PASS01',
          userId: 'user_1',
          points: 300,
          status: 'pending',
          channel: 'manual',
        }),
      });
      CreditRechargeRequest.findByIdAndUpdate = async (id, payload) => {
        updates.push({ id, payload });
        return { ok: true };
      };
      CreditAccount.findOneAndUpdate = async () => ({
        _id: 'acc_1',
        userId: 'user_1',
        paidBalance: 300,
        bonusBalance: 0,
        totalPaidGranted: 300,
        totalBonusGranted: 0,
        totalPaidConsumed: 0,
        totalBonusConsumed: 0,
      });
      CreditLedger.create = async (payload) => ({
        _id: 'ledger_1',
        createdAt: new Date('2026-04-06T15:10:00Z'),
        ...payload,
      });

      const res = createMockRes();
      await handler({
        params: { id: 'req_approve_1' },
        body: { action: 'approve', adminNote: '线下已确认到账' },
        user: { _id: 'admin_1', role: 'admin' },
      }, res, (err) => { throw err; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
      assert.match(String(res.body.message || ''), /已通过并入账/);
      assert.equal(updates.length, 1);
      assert.equal(updates[0].payload.status, 'approved');
      assert.equal(updates[0].payload.adminNote, '线下已确认到账');
    } finally {
      CreditRechargeRequest.findById = originalFindById;
      CreditRechargeRequest.findByIdAndUpdate = originalFindByIdAndUpdate;
      CreditAccount.findOneAndUpdate = originalAccountUpdate;
      CreditLedger.create = originalLedgerCreate;
    }
  });

  it('allows admins to grant credits directly from the users route', async () => {
    const handler = getRouteHandler(createAdminUsersRouter(), '/users/:id/credits/grant', 'post', 1);
    assert.ok(handler);

    const originalUserFindById = User.findById;
    const originalAccountUpdate = CreditAccount.findOneAndUpdate;
    const originalLedgerCreate = CreditLedger.create;
    const originalLedgerFind = CreditLedger.find;
    const originalCreditOrderFind = CreditOrder.find;

    try {
      User.findById = () => ({
        lean: async () => ({
          _id: 'user_2',
          username: 'demo',
          nickname: 'Demo',
        }),
      });
      CreditAccount.findOneAndUpdate = async () => ({
        _id: 'acc_2',
        userId: 'user_2',
        paidBalance: 500,
        bonusBalance: 0,
        totalPaidGranted: 500,
        totalBonusGranted: 0,
        totalPaidConsumed: 0,
        totalBonusConsumed: 0,
      });
      CreditLedger.create = async (payload) => ({
        _id: 'ledger_2',
        createdAt: new Date('2026-04-06T15:20:00Z'),
        ...payload,
      });
      CreditLedger.find = () => mockFindResult([
        {
          _id: 'ledger_2',
          direction: 'in',
          points: 500,
          paidDelta: 500,
          bonusDelta: 0,
          bucket: 'paid',
          reasonType: 'admin_recharge',
          note: '线下到账',
          paidBalanceAfter: 500,
          bonusBalanceAfter: 0,
          createdAt: new Date('2026-04-06T15:20:00Z'),
        },
      ]);
      CreditOrder.find = () => mockFindResult([]);

      const res = createMockRes();
      await handler({
        params: { id: 'user_2' },
        body: { points: 500, bucket: 'paid', note: '线下到账' },
        user: { _id: 'admin_1', role: 'admin' },
      }, res, (err) => { throw err; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
      assert.match(String(res.body.message || ''), /充值积分已到账/);
      assert.equal(res.body.account.totalBalance, 500);
      assert.equal(Array.isArray(res.body.creditLedgers), true);
    } finally {
      User.findById = originalUserFindById;
      CreditAccount.findOneAndUpdate = originalAccountUpdate;
      CreditLedger.create = originalLedgerCreate;
      CreditLedger.find = originalLedgerFind;
      CreditOrder.find = originalCreditOrderFind;
    }
  });
});
