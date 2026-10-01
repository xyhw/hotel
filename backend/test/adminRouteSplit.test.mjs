import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createAdminUsersRouter } from '../src/routes/admin/users.mjs';
import { createAdminMonitorsRouter } from '../src/routes/admin/monitors.mjs';
import { createAdminOperationsRouter } from '../src/routes/admin/operations.mjs';
import { createAdminAccessRouter } from '../src/routes/admin/access.mjs';
import { createAdminAiRouter } from '../src/routes/admin/ai.mjs';
import { createAdminRobotGroupsRouter } from '../src/routes/admin/robotGroups.mjs';

function collectRoutePaths(router) {
  return (router?.stack || [])
    .filter((layer) => layer?.route?.path)
    .map((layer) => layer.route.path);
}

describe('admin route split', () => {
  it('exposes users admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminUsersRouter());
    assert.ok(paths.includes('/users'));
    assert.ok(paths.includes('/users/:id/detail'));
    assert.ok(paths.includes('/users/:id/plan'));
  });

  it('exposes monitor admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminMonitorsRouter());
    assert.ok(paths.includes('/monitors'));
    assert.ok(paths.includes('/monitors/:hotelId/detail'));
    assert.ok(paths.includes('/monitors/:hotelId/refresh'));
  });

  it('exposes operations admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminOperationsRouter());
    assert.ok(paths.includes('/logs'));
    assert.ok(paths.includes('/config'));
    assert.ok(paths.includes('/scrape-jobs'));
    assert.ok(paths.includes('/service-logs'));
  });

  it('exposes access admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminAccessRouter());
    assert.ok(paths.includes('/options'));
    assert.ok(paths.includes('/permissions'));
    assert.ok(paths.includes('/groups'));
    assert.ok(paths.includes('/plans'));
  });

  it('exposes ai and mail admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminAiRouter());
    assert.ok(paths.includes('/ai-advice-config'));
    assert.ok(paths.includes('/ai-rule-config'));
    assert.ok(paths.includes('/mail-config'));
    assert.ok(paths.includes('/mail-config/test'));
  });

  it('exposes robot-groups admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminRobotGroupsRouter());
    assert.ok(paths.includes('/robot-groups'));
    assert.ok(paths.includes('/robot-groups/:id'));
  });
});
