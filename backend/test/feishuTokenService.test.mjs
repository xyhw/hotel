import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  getTenantAccessToken,
  setFeishuTokenFetchForTest,
  resetFeishuTokenCacheForTest,
} from '../src/services/feishuTokenService.mjs';

let fetchCalls = [];
function mockFetch(impl) {
  fetchCalls = [];
  setFeishuTokenFetchForTest(async (url, init) => {
    fetchCalls.push([url, init]);
    return impl(url, init);
  });
}

describe('feishuTokenService 凭证管理', () => {
  beforeEach(() => {
    resetFeishuTokenCacheForTest();
    fetchCalls = [];
  });

  it('成功获取并缓存 token', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, msg: 'ok', tenant_access_token: 't-tok-123', expire: 7200 }),
    }));

    const res1 = await getTenantAccessToken('cli_a', 'sec_a');
    assert.equal(res1.ok, true);
    assert.equal(res1.token, 't-tok-123');
    assert.equal(fetchCalls.length, 1);

    // 第二次调用:命中缓存,不发网络请求
    const res2 = await getTenantAccessToken('cli_a', 'sec_a');
    assert.equal(res2.ok, true);
    assert.equal(res2.token, 't-tok-123');
    assert.equal(fetchCalls.length, 1);
  });

  it('缺少 appId 或 appSecret 时快速失败', async () => {
    const r1 = await getTenantAccessToken('', 'sec');
    assert.equal(r1.ok, false);
    const r2 = await getTenantAccessToken('cli', '');
    assert.equal(r2.ok, false);
    assert.equal(fetchCalls.length, 0);
  });

  it('force:true 强制绕过缓存换新', async () => {
    let count = 0;
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, msg: 'ok', tenant_access_token: `t-tok-${++count}`, expire: 7200 }),
    }));

    const r1 = await getTenantAccessToken('cli_a', 'sec_a');
    assert.equal(r1.token, 't-tok-1');

    const r2 = await getTenantAccessToken('cli_a', 'sec_a', { force: true });
    assert.equal(r2.token, 't-tok-2');
    assert.equal(fetchCalls.length, 2);
  });

  it('并发请求同一 appId 触发单飞,只发一次网络请求', async () => {
    let calls = 0;
    mockFetch(async () => {
      calls++;
      // 模拟微延迟
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 0, msg: 'ok', tenant_access_token: 't-shared', expire: 7200 }),
      };
    });

    const [r1, r2, r3] = await Promise.all([
      getTenantAccessToken('cli_dup', 'sec'),
      getTenantAccessToken('cli_dup', 'sec'),
      getTenantAccessToken('cli_dup', 'sec'),
    ]);
    assert.equal(r1.token, 't-shared');
    assert.equal(r2.token, 't-shared');
    assert.equal(r3.token, 't-shared');
    assert.equal(calls, 1, '同 appId 并发必须合并为单次网络请求');
  });

  it('飞书返回非 0 code 时返回失败', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 10014, msg: 'app secret invalid' }),
    }));

    const res = await getTenantAccessToken('cli_bad', 'sec_bad');
    assert.equal(res.ok, false);
    assert.match(res.error, /10014/);
  });

  it('网络异常时返回失败不抛崩', async () => {
    mockFetch(async () => {
      throw new Error('ETIMEDOUT');
    });

    const res = await getTenantAccessToken('cli_net', 'sec_net');
    assert.equal(res.ok, false);
    assert.match(res.error, /ETIMEDOUT/);
  });
});
