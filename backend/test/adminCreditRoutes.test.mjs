import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createAdminUsersRouter } from '../src/routes/admin/users.mjs';
import { createAdminAccessRouter } from '../src/routes/admin/access.mjs';
import { createAdminOperationsRouter } from '../src/routes/admin/operations.mjs';

function collectRoutePaths(router) {
  return (router?.stack || [])
    .filter((layer) => layer?.route?.path)
    .map((layer) => layer.route.path);
}

describe('admin credit routes', () => {
  it('exposes manual credit grant route on the patched users router', () => {
    const paths = collectRoutePaths(createAdminUsersRouter());
    assert.ok(paths.includes('/users/:id/credits/grant'));
  });

  it('keeps plan configuration route on the patched access router', () => {
    const paths = collectRoutePaths(createAdminAccessRouter());
    assert.ok(paths.includes('/plans'));
    assert.ok(paths.includes('/plans/:code'));
  });

  it('exposes credit order listing route on the patched operations router', () => {
    const paths = collectRoutePaths(createAdminOperationsRouter());
    assert.ok(paths.includes('/credit-orders'));
  });

  it('exposes credit recharge management routes on the operations router', () => {
    const paths = collectRoutePaths(createAdminOperationsRouter());
    assert.ok(paths.includes('/credit-recharges'));
    assert.ok(paths.includes('/credit-recharges/:id/review'));
  });
});
