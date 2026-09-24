import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wechatRouteSource = readFileSync(new URL('../src/routes/wechat.mjs', import.meta.url), 'utf8');
const authRouteSource = readFileSync(new URL('../src/routes/auth.mjs', import.meta.url), 'utf8');

describe('wechat login disabled mode', () => {
  it('stubs wechat oauth login endpoints with 410 gone', () => {
    // 三个 OAuth 登录端点均应返回 410 下线桩
    assert.equal(wechatRouteSource.includes("router.get('/mp/oauth-url'"), true);
    assert.equal(wechatRouteSource.includes("router.get('/mp/callback'"), true);
    assert.equal(wechatRouteSource.includes("router.get('/mp/config'"), true);
    // oauth-url 与 callback 必须是 410 桩，不能回归到真实 OAuth 逻辑
    assert.match(wechatRouteSource, /\/mp\/oauth-url[\s\S]*?410/);
    assert.match(wechatRouteSource, /\/mp\/callback[\s\S]*?410/);
  });

  it('no longer creates users or issues JWT via wechat callback', () => {
    // 登录链路已下线：回调里不允许再出现自动建号 / JWT 签发
    assert.equal(wechatRouteSource.includes('User.create'), false);
    assert.equal(wechatRouteSource.includes('signToken'), false);
    assert.equal(wechatRouteSource.includes('getOAuthToken'), false);
  });

  it('disables wechat bind endpoints', () => {
    assert.match(wechatRouteSource, /\/mp\/bind[\s\S]*?410/);
  });

  it('reports oauthEnabled false in config probe', () => {
    assert.equal(wechatRouteSource.includes('oauthEnabled: false'), true);
    assert.equal(wechatRouteSource.includes('oauthEnabled: true'), false);
  });

  it('keeps mp server verification and message push intact', () => {
    // 通知链路不受登录下线影响：公众号服务器验证与消息推送必须保留
    assert.equal(wechatRouteSource.includes("router.get('/mp/server'"), true);
    assert.equal(wechatRouteSource.includes("router.post('/mp/server'"), true);
    assert.equal(wechatRouteSource.includes('verifySignature'), true);
  });

  it('keeps auth.mjs wechat login stubs consistent', () => {
    assert.equal(authRouteSource.includes("respondWechatAuthDisabled(res, '微信登录');"), true);
    assert.equal(authRouteSource.includes('res.status(410)'), true);
  });
});
