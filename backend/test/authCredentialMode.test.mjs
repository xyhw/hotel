import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const authRouteSource = readFileSync(new URL('../src/routes/auth.mjs', import.meta.url), 'utf8');

describe('auth credential mode', () => {
  it('disables wechat auth endpoints explicitly', () => {
    assert.equal(authRouteSource.includes("respondWechatAuthDisabled(res, '微信登录');"), true);
    assert.equal(authRouteSource.includes("respondWechatAuthDisabled(res, '微信绑定');"), true);
    assert.equal(authRouteSource.includes("res.status(410).json"), true);
  });

  it('allows legacy accounts to set an initial password', () => {
    assert.equal(authRouteSource.includes('const hasPassword = Boolean(req.user.passwordHash);'), true);
    assert.equal(authRouteSource.includes("message: hasPassword ? '密码已更新' : '密码已设置'"), true);
  });
});
