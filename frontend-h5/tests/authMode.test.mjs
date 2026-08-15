import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const loginViewSource = readFileSync(new URL('../src/pages/Login.vue', import.meta.url), 'utf8');
const profileViewSource = readFileSync(new URL('../src/pages/Profile.vue', import.meta.url), 'utf8');
const authServiceSource = readFileSync(new URL('../src/services/auth.ts', import.meta.url), 'utf8');

describe('h5 auth mode', () => {
  it('removes wechat login entry points from the login page and auth service', () => {
    assert.equal(loginViewSource.includes('微信一键登录'), false);
    assert.equal(authServiceSource.includes("/api/auth/wx-login"), false);
    assert.equal(authServiceSource.includes("/api/auth/wechat/h5-authorize-url"), false);
  });

  it('removes wechat bind and unbind entry points from the profile page', () => {
    assert.equal(profileViewSource.includes('绑定微信'), false);
    assert.equal(profileViewSource.includes('解绑微信'), false);
  });
});
