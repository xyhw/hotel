// backend/test/feishuSso.test.mjs
// 飞书网页应用 JSSDK 免登（2026-10-27）：
// 客户端内 requestAccess/requestAuthCode 拿预授权码 code → 后端换 user_access_token
// → 取 open_id → 匹配 AibotIdentity → 签发标准 JWT。
//
// 关键价值：这条链路走客户端 JSSDK 桥接，不跳 accounts.feishu.cn 授权页，
// 因此不受外部组织用户 20010 权限墙影响（待真机验证）；且入口 URL 可固定不变。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { exchangeFeishuSsoCode } from '../src/services/feishuSsoService.mjs';

const authSource = readFileSync(new URL('../src/routes/auth.mjs', import.meta.url), 'utf8');
const mainSource = readFileSync(new URL('../../frontend-h5/src/main.ts', import.meta.url), 'utf8');
const ssoSource = readFileSync(new URL('../../frontend-h5/src/services/feishuSso.ts', import.meta.url), 'utf8');

const APP = { appId: 'cli_test_app', appSecret: 'secret_test' };

// 构造可编排的 fetch 桩：按 URL 分发响应
function mkFetch(handlers) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null, headers: init.headers || {} });
    for (const [matcher, respond] of handlers) {
      if (String(url).includes(matcher)) {
        const out = typeof respond === 'function' ? respond(init) : respond;
        return {
          ok: out.status ? out.status < 400 : true,
          status: out.status || 200,
          json: async () => out.body,
        };
      }
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  impl.calls = calls;
  return impl;
}

describe('飞书 JSSDK 免登：code 换身份', () => {
  it('成功链路：app_access_token → user_access_token → 返回 open_id', async () => {
    const fetchImpl = mkFetch([
      ['app_access_token', { body: { code: 0, app_access_token: 'aat_123', expire: 7200 } }],
      ['authen/v1/access_token', {
        body: { code: 0, data: { access_token: 'uat_456', open_id: 'ou_abc', union_id: 'on_def', user_id: 'uid_1', name: '测试用户' } },
      }],
    ]);

    const out = await exchangeFeishuSsoCode({ code: 'pre_code', ...APP, fetchImpl });

    assert.equal(out.ok, true);
    assert.equal(out.openId, 'ou_abc');
    assert.equal(out.unionId, 'on_def');
    assert.equal(out.name, '测试用户');

    // 第一步：app_access_token 用 app_id/app_secret
    assert.match(fetchImpl.calls[0].url, /auth\/v3\/app_access_token\/internal$/);
    assert.deepEqual(fetchImpl.calls[0].body, { app_id: APP.appId, app_secret: APP.appSecret });

    // 第二步：用 Bearer app_access_token + authorization_code
    assert.match(fetchImpl.calls[1].url, /authen\/v1\/access_token$/);
    assert.equal(fetchImpl.calls[1].headers.Authorization, 'Bearer aat_123');
    assert.deepEqual(fetchImpl.calls[1].body, { grant_type: 'authorization_code', code: 'pre_code' });
  });

  it('缺 code / 缺 appId / 缺 appSecret → 直接失败，不发请求', async () => {
    const fetchImpl = mkFetch([]);
    for (const args of [
      { code: '', appId: APP.appId, appSecret: APP.appSecret },
      { code: 'x', appId: '', appSecret: APP.appSecret },
      { code: 'x', appId: APP.appId, appSecret: '' },
    ]) {
      const out = await exchangeFeishuSsoCode({ ...args, fetchImpl });
      assert.equal(out.ok, false);
      assert.match(out.error, /missing|缺失|参数/);
    }
    assert.equal(fetchImpl.calls.length, 0, '参数不全不应发起网络请求');
  });

  it('app_access_token 获取失败 → 返回失败原因', async () => {
    const fetchImpl = mkFetch([
      ['app_access_token', { body: { code: 10003, msg: 'invalid app_secret' } }],
    ]);
    const out = await exchangeFeishuSsoCode({ code: 'c', ...APP, fetchImpl });
    assert.equal(out.ok, false);
    assert.match(out.error, /invalid app_secret/);
  });

  it('user_access_token 换取失败（code 过期等）→ 返回失败原因', async () => {
    const fetchImpl = mkFetch([
      ['app_access_token', { body: { code: 0, app_access_token: 'aat_123' } }],
      ['authen/v1/access_token', { body: { code: 20003, msg: 'code expired' } }],
    ]);
    const out = await exchangeFeishuSsoCode({ code: 'expired', ...APP, fetchImpl });
    assert.equal(out.ok, false);
    assert.match(out.error, /code expired/);
  });

  it('响应缺 open_id → 判定失败（不能签发无身份 JWT）', async () => {
    const fetchImpl = mkFetch([
      ['app_access_token', { body: { code: 0, app_access_token: 'aat_123' } }],
      ['authen/v1/access_token', { body: { code: 0, data: { access_token: 'uat' } } }],
    ]);
    const out = await exchangeFeishuSsoCode({ code: 'c', ...APP, fetchImpl });
    assert.equal(out.ok, false);
    assert.match(out.error, /open_id|身份/);
  });

  it('网络异常被捕获为失败对象（不向调用方抛错）', async () => {
    const fetchImpl = async () => { throw new Error('ECONNRESET'); };
    const out = await exchangeFeishuSsoCode({ code: 'c', ...APP, fetchImpl });
    assert.equal(out.ok, false);
    assert.match(out.error, /ECONNRESET/);
  });
});

describe('后端路由契约：POST /api/auth/feishu-sso', () => {
  it('存在免登端点，且按 open_id 匹配已有身份后签发 JWT', () => {
    assert.ok(authSource.includes("'/feishu-sso'"), '须有 POST /api/auth/feishu-sso 端点');
    assert.ok(/exchangeFeishuSsoCode/.test(authSource), '须调用 feishuSsoService 换身份');
    assert.ok(/feishuOpenId:\s*[\w.]*openId/i.test(authSource), '须按 feishuOpenId 匹配身份');
    assert.ok(/signToken\(user\)/.test(authSource), '匹配到用户后须签发标准 JWT');
  });

  it('未绑定用户 → 明确引导去私聊机器人建号（而不是 500）', () => {
    assert.match(authSource, /feishu-sso[\s\S]{0,1500}(私聊|发一条|机器人)/, '未绑定时须引导用户私聊机器人');
  });
});

describe('前端契约：JSSDK 免登接入', () => {
  it('feishuSso 服务使用 requestAccess，并在 errno 103 时降级 requestAuthCode', () => {
    assert.ok(/requestAccess/.test(ssoSource), '须调用 requestAccess');
    assert.ok(/requestAuthCode/.test(ssoSource), '低版本客户端须降级 requestAuthCode');
    assert.ok(/103/.test(ssoSource), '须处理 errno 103 降级');
    assert.ok(/h5sdk/.test(ssoSource), '须等待 window.h5sdk.ready');
  });

  it('feishuSso 服务有超时/异常兜底，且仅飞书环境触发', () => {
    assert.match(ssoSource, /Feishu|Lark/, '须校验飞书 UA，非飞书环境不触发');
    assert.match(ssoSource, /timeout|Timeout|setTimeout/, '须有超时兜底，避免卡住首屏');
    assert.match(ssoSource, /catch/, '异常不得冒泡阻塞应用启动');
  });

  it('应用启动时按需尝试免登（默认关闭，?sso=1 显式开启）', () => {
    assert.ok(/tryFeishuSsoLogin/.test(mainSource), 'main.ts 须引用 tryFeishuSsoLogin');
    assert.match(mainSource, /shouldTrySso/, '须有显式开关函数');
    assert.match(mainSource, /get\('sso'\)\s*===\s*'1'/, '仅 ?sso=1 时尝试');
    assert.match(
      mainSource,
      /!hadToken\s*&&\s*shouldTrySso\(\)/,
      '默认不自动调用（避免机器人链接打开时飞书弹「授权失败」）',
    );
    assert.match(mainSource, /getStoredAuthToken|hadToken/, '已有登录态时须跳过免登尝试');
  });
});
