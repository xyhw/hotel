import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildLoginRedirectPath, normalizeRelativeRedirect } from '../../shared/loginRedirect.mjs';

describe('login redirect helpers', () => {
  it('normalizes invalid or login-bound redirects to root', () => {
    assert.equal(normalizeRelativeRedirect('', '/'), '/');
    assert.equal(normalizeRelativeRedirect('https://example.com', '/'), '/');
    assert.equal(normalizeRelativeRedirect('/login?redirect=%2Falerts', '/'), '/');
  });

  it('builds a login redirect url for protected pages', () => {
    assert.equal(
      buildLoginRedirectPath('/alerts?tab=pending'),
      '/login?redirect=%2Falerts%3Ftab%3Dpending'
    );
    assert.equal(buildLoginRedirectPath('/login'), '/login');
  });
});
