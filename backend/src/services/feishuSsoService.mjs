// backend/src/services/feishuSsoService.mjs
// 飞书网页应用 JSSDK 免登（2026-10-27）。
//
// 与 magic token 方案的分工：
//   - magic token：机器人消息里的**动态**链接（每次签发，已验证对外部用户 100% 可用）
//   - 本服务：**固定入口**（工作台应用 / 固定 URL）的免登——页面在飞书客户端内加载后
//     通过 JSSDK 的 requestAccess/requestAuthCode 拿预授权码，交给本服务换身份。
//
// 为什么这条链路不受外部组织用户 20010 限制（关键）：
//   20010 发生在浏览器跳转 accounts.feishu.cn 授权页、由平台校验企业归属时；
//   而 requestAccess 由飞书**客户端**在本机桥接返回预授权码，不经过授权页跳转。
//
// 换票链路（官方网页应用免登标准流程）：
//   ① POST /open-apis/auth/v3/app_access_token/internal  (app_id + app_secret) → app_access_token
//   ② POST /open-apis/authen/v1/access_token              (Bearer app_access_token + code) → user_access_token + open_id

const FEISHU_BASE = 'https://open.feishu.cn/open-apis';

// 统一取 JSON（非 2xx 也尽量解析出飞书错误码，便于归因）
async function postJson(fetchImpl, url, { headers = {}, body } = {}) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
    body: JSON.stringify(body || {}),
  });
  let payload = {};
  try {
    payload = await res.json();
  } catch {
    payload = {};
  }
  return { status: res.status, ok: res.ok, payload };
}

/**
 * 用网页应用免登预授权码换取用户身份
 * @param {Object} params
 * @param {string} params.code    客户端 requestAccess/requestAuthCode 返回的预授权码
 * @param {string} params.appId   飞书应用 App ID
 * @param {string} params.appSecret 飞书应用 App Secret
 * @param {Function} [params.fetchImpl] 测试注入
 * @returns {Promise<{ok:boolean, openId?:string, unionId?:string, userId?:string, name?:string, error?:string}>}
 */
export async function exchangeFeishuSsoCode({ code, appId, appSecret, fetchImpl } = {}) {
  const cleanCode = String(code || '').trim();
  const cleanAppId = String(appId || '').trim();
  const cleanSecret = String(appSecret || '').trim();
  if (!cleanCode || !cleanAppId || !cleanSecret) {
    return { ok: false, error: '参数缺失：需要 code / appId / appSecret' };
  }
  const doFetch = fetchImpl || globalThis.fetch;

  try {
    // ① 应用级凭证（拿 user_access_token 的前置）
    const tokenRes = await postJson(doFetch, `${FEISHU_BASE}/auth/v3/app_access_token/internal`, {
      body: { app_id: cleanAppId, app_secret: cleanSecret },
    });
    const appAccessToken = tokenRes.payload?.app_access_token;
    if (!appAccessToken) {
      return {
        ok: false,
        error: tokenRes.payload?.msg || `获取 app_access_token 失败（HTTP ${tokenRes.status}）`,
      };
    }

    // ② 预授权码 → 用户凭证 + 身份
    const userRes = await postJson(doFetch, `${FEISHU_BASE}/authen/v1/access_token`, {
      headers: { Authorization: `Bearer ${appAccessToken}` },
      body: { grant_type: 'authorization_code', code: cleanCode },
    });
    const data = userRes.payload?.data || {};
    if (!data.open_id) {
      return {
        ok: false,
        error: userRes.payload?.msg || `换取用户身份失败（缺少 open_id，HTTP ${userRes.status}）`,
      };
    }

    return {
      ok: true,
      openId: String(data.open_id),
      unionId: String(data.union_id || ''),
      userId: String(data.user_id || ''),
      name: String(data.name || ''),
    };
  } catch (err) {
    return { ok: false, error: err?.message || '网络异常' };
  }
}
