// src/services/feishuTokenService.mjs
// 飞书自建应用凭证管理：获取并缓存 tenant_access_token。
// 官方规范:
//   - POST https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal
//   - body: { app_id, app_secret }
//   - 有效期最大 2 小时；剩余有效期 < 30 分钟时调用会发放新 token（双 token 并存）
//   - 响应: { code: 0, msg: 'ok', tenant_access_token: 't-xxx', expire: 7200 }
// 本模块策略:
//   - 进程内按 appId 缓存 { token, expireAtMs }
//   - 剩余有效期 ≥ 30 分钟直接用缓存；< 30 分钟或缺失时异步换新
//   - 单飞（single-flight）：并发请求同一 appId 时共享同一个网络 Promise，防击穿

const FEISHU_AUTH_URL = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal';
const PROACTIVE_REFRESH_MARGIN_MS = 30 * 60 * 1000; // 30 分钟提前刷新

// 缓存表: appId -> { token, expireAtMs }
const tokenCache = new Map();
// 单飞表: appId -> Promise<string>
const inflightRequests = new Map();

// 测试钩子
let injectedFetch = null;
export function setFeishuTokenFetchForTest(impl) {
  injectedFetch = impl;
}
export function resetFeishuTokenCacheForTest() {
  tokenCache.clear();
  inflightRequests.clear();
  injectedFetch = null;
}

/**
 * 获取指定自建应用的 tenant_access_token
 * @param {string} appId 飞书应用 appId (cli_xxx)
 * @param {string} appSecret 飞书应用 appSecret
 * @param {object} [opts]
 * @param {boolean} [opts.force] 强制绕过缓存换新
 * @param {function} [opts.fetchImpl] 测试注入 fetch
 * @returns {Promise<{ ok: boolean, token?: string, error?: string }>}
 */
export async function getTenantAccessToken(appId, appSecret, opts = {}) {
  const aid = String(appId || '').trim();
  const secret = String(appSecret || '').trim();
  if (!aid || !secret) {
    return { ok: false, error: '缺少 appId 或 appSecret' };
  }

  const now = Date.now();
  const cached = tokenCache.get(aid);
  if (!opts.force && cached && cached.expireAtMs - now > PROACTIVE_REFRESH_MARGIN_MS) {
    return { ok: true, token: cached.token };
  }

  // 单飞:同 appId 并发调用共享同一刷新 Promise
  if (inflightRequests.has(aid)) {
    try {
      const token = await inflightRequests.get(aid);
      return { ok: true, token };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  const p = (async () => {
    const impl = opts.fetchImpl || injectedFetch || fetch;
    let res;
    try {
      res = await impl(FEISHU_AUTH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: aid, app_secret: secret }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`请求飞书鉴权网络失败: ${err.message}`);
    }

    let body;
    try {
      body = await res.json();
    } catch {
      throw new Error(`飞书鉴权响应非 JSON (HTTP ${res.status})`);
    }

    if (body?.code !== 0 || !body?.tenant_access_token) {
      const msg = body?.msg || `HTTP ${res.status}`;
      throw new Error(`飞书鉴权失败(code=${body?.code}): ${msg}`);
    }

    const expireSec = Number(body.expire) || 7200;
    const expireAtMs = Date.now() + expireSec * 1000;
    tokenCache.set(aid, { token: body.tenant_access_token, expireAtMs });
    return body.tenant_access_token;
  })();

  inflightRequests.set(aid, p);
  try {
    const token = await p;
    return { ok: true, token };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    inflightRequests.delete(aid);
  }
}
