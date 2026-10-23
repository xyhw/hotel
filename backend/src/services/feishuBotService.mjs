// src/services/feishuBotService.mjs
// 飞书群自定义机器人 webhook 推送通道（与 wecomBotService 对标）。
// 官方文档: https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot
// 关键约束:
//   - 单租户单机器人 100 条/分钟、5 条/秒（进程内按 token 限流兜底 100/min）
//   - 请求体 ≤ 20KB；自定义机器人无数据访问权限（不能传图/取用户信息）
//   - 安全设置三选一: 自定义关键词 / IP 白名单 / 签名校验
//     · 签名: HmacSHA256(key = timestamp + "\n" + secret, data = "") → base64
//     · timestamp 为秒级时间戳,距请求时间须 < 1 小时
//   - 错误码: 9499 Bad Request(key 失效/请求体格式错) / 19021 签名失败 /
//             19022 IP 不在白名单 / 19024 关键词未命中 / 11232 触发限流
//   - 成功响应: HTTP 200 + {"code": 0, "msg": "success"}

import { createHmac } from 'node:crypto';

const FEISHU_BOT_WEBHOOK_BASE = 'https://open.feishu.cn/open-apis/bot/v2/hook';
// 国际版 Lark 同样支持（host 白名单用于 key 归一化校验）
const FEISHU_HOSTS = new Set(['open.feishu.cn', 'open.larksuite.com']);
export const FEISHU_BOT_MAX_PER_MIN = 100;

// ---- 限流:进程内滑动窗口,按 token 维度(官方 100/min,程序化兜底) ----
const rateBuckets = new Map(); // token -> 最近 60s 内已发送的时间戳数组
function rateLimited(token, now = Date.now()) {
  const arr = (rateBuckets.get(token) || []).filter((t) => now - t < 60_000);
  if (arr.length >= FEISHU_BOT_MAX_PER_MIN) {
    rateBuckets.set(token, arr);
    return true;
  }
  arr.push(now);
  rateBuckets.set(token, arr);
  return false;
}
export function resetFeishuBotRateStateForTest() {
  rateBuckets.clear();
}

// ---- 签名校验:HmacSHA256(timestamp + "\n" + secret, "") → base64 ----
// timestamp 为秒级字符串;开启签名校验的机器人必须携带 timestamp + sign 两个字段。
export function buildFeishuSign(secret, timestampSec = Math.floor(Date.now() / 1000)) {
  const key = `${timestampSec}\n${String(secret || '')}`;
  return createHmac('sha256', key).update('').digest('base64');
}

// ---- 错误分类:返回稳定 errorType,供告警回写与前端提示使用 ----
// 对齐 wecomBotService 的稳定契约,并补充飞书特有错误类型。
export function classifyFeishuError(status, body) {
  const code = body?.code;
  const msg = String(body?.msg || '');
  if (code === 9499) return 'invalid_key';
  if (code === 19021) return 'sign_error';
  if (code === 19022) return 'ip_not_allowed';
  if (code === 19024) return 'keyword_missing';
  if (code === 11232 || String(code).startsWith('1123')) return 'rate_limited';
  if (typeof code === 'number' && code !== 0) return 'api_error';
  if (status !== 200) return 'http_error';
  return 'unknown';
}

const FEISHU_ERROR_HINTS = {
  invalid_key: 'webhook 地址无效或请求体格式错误(9499)',
  sign_error: '签名校验失败,请核对签名密钥(19021)',
  ip_not_allowed: '服务器 IP 不在机器人白名单内(19022)',
  keyword_missing: '消息未包含机器人配置的关键词(19024)',
  rate_limited: '已超过该机器人 100 条/分钟限制(11232)',
};

// 测试钩子:允许路由级集成测试注入 stub fetch,避免真发飞书请求。
let injectedFetch = null;
export function setFeishuFetchForTest(impl) {
  injectedFetch = impl;
}

// ---- 发送核心:构造 payload 并 POST webhook ----
// token: 归一化后的 hook token;secret: 可选签名密钥(开启签名校验时必填)
async function postWebhook(token, payload, { fetchImpl, secret } = {}) {
  const impl = fetchImpl || injectedFetch || fetch;
  const t = String(token || '').trim();
  if (!t) return { success: false, errorType: 'invalid_key', error: 'webhook token 为空' };
  if (rateLimited(t)) {
    return { success: false, errorType: 'rate_limited', error: '已超过该机器人 100 条/分钟限制,请稍后重试' };
  }
  // 签名:开启校验的机器人必须带 timestamp + sign(秒级时间戳)
  const body = { ...payload };
  if (secret) {
    const timestampSec = Math.floor(Date.now() / 1000);
    body.timestamp = String(timestampSec);
    body.sign = buildFeishuSign(secret, timestampSec);
  }
  const url = `${FEISHU_BOT_WEBHOOK_BASE}/${encodeURIComponent(t)}`;
  let res;
  try {
    res = await impl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    return { success: false, errorType: 'network_error', error: `请求飞书失败: ${err.message}` };
  }
  let parsed;
  try {
    parsed = await res.json();
  } catch {
    return { success: false, errorType: 'bad_response', error: `飞书响应非 JSON(HTTP ${res.status})` };
  }
  if (parsed?.code === 0) return { success: true };
  const errorType = classifyFeishuError(res.status, parsed);
  const hint = FEISHU_ERROR_HINTS[errorType] || '';
  return {
    success: false,
    errorType,
    error: `飞书推送失败(code=${parsed?.code}): ${parsed?.msg || '未知错误'}${hint ? ` - ${hint}` : ''}`,
  };
}

// ---- 消息类型 ----
// 纯文本消息:告警线走这条腿(与企微 text 同语义,不做 markdown 渲染)
export async function sendFeishuText(token, { content, secret } = {}, opts = {}) {
  return postWebhook(token, { msg_type: 'text', content: { text: String(content || '') } }, { ...opts, secret });
}

// ---- 卡片 markdown 出站适配 ----
// 飞书卡片 markdown 支持加粗/链接/列表;`---` 分割线渲染不稳,统一改全角破折号(与 aibot 方言同策略)。
export function formatForFeishu(content) {
  if (!content) return '';
  return String(content)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (/^-{3,}\s*$/.test(line) ? '—————————' : line))
    .join('\n');
}

// markdown 消息:发 interactive 卡片(schema 2.0,markdown element 保留 **加粗**/链接/列表排版)
// 标题取 content 首行(剥掉 ** 加粗壳);无首行时用默认标题。
export function buildFeishuCardPayload({ content, title } = {}) {
  const text = formatForFeishu(String(content || ''));
  const lines = text.split('\n');
  let cardTitle = String(title || '').trim();
  if (!cardTitle && lines.length) {
    cardTitle = lines[0].replace(/\*\*([^*]*)\*\*/g, '$1').trim();
  }
  if (!cardTitle) cardTitle = 'HotelRadar 通知';
  // 正文去掉首行标题,避免卡片标题与正文首行重复展示
  const bodyLines = cardTitle === lines[0].replace(/\*\*([^*]*)\*\*/g, '$1').trim() ? lines.slice(1) : lines;
  const bodyText = bodyLines.join('\n').trim();
  const card = {
    schema: '2.0',
    header: {
      title: { tag: 'plain_text', content: cardTitle.slice(0, 100) },
      template: 'blue',
    },
    body: {
      elements: bodyText
        ? [{ tag: 'markdown', content: bodyText }]
        : [{ tag: 'markdown', content: cardTitle.slice(0, 100) }],
    },
  };
  return { msg_type: 'interactive', card };
}

// markdown 消息:采集播报/AI 日报走这条腿(卡片渲染 markdown,排版最接近企微 webhook 效果)
export async function sendFeishuMarkdown(token, { content, title, secret } = {}, opts = {}) {
  const payload = buildFeishuCardPayload({ content, title });
  return postWebhook(token, payload, { ...opts, secret });
}

// 群通知连通性测试:用户在「配置通知」里点「发送测试」时调用(H5 门店绑定视角)
export async function sendFeishuTestMessage(token, { hotelName = '' } = {}, opts = {}) {
  const ts = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  const content = [
    '✅ 飞书群通知配置成功',
    hotelName ? `🏨 门店: ${hotelName}` : '',
    `🕐 时间: ${ts}`,
    '本群将接收该门店的价格/库存告警与采集播报推送。',
    '提示: 飞书群机器人仅支持推送,查询房价等互动请在企微群里 @机器人 使用。',
  ]
    .filter(Boolean)
    .join('\n');
  return sendFeishuText(token, { content }, opts);
}

// ---- key 归一化与脱敏 ----
// 接受完整 webhook 地址或纯 token 两种形态,统一归一化为纯 token;空串代表解绑。
// webhook 地址形态: https://open.feishu.cn/open-apis/bot/v2/hook/{token}
export function normalizeFeishuKey(input) {
  const s = String(input || '').trim();
  if (!s) return { error: null, key: '' };
  let token = s;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (!FEISHU_HOSTS.has(u.hostname)) {
        return { error: 'webhook 地址格式不正确:应为飞书开放平台域名(open.feishu.cn)', key: '' };
      }
      const m = u.pathname.match(/\/bot\/v2\/hook\/([^/?#]+)/);
      token = m ? decodeURIComponent(m[1]) : '';
    } catch {
      return { error: 'webhook 地址格式不正确', key: '' };
    }
  }
  token = String(token || '').trim();
  if (!token || token.length < 8) {
    return { error: '飞书 webhook 格式不正确:应为完整 webhook 地址或 token', key: '' };
  }
  return { error: null, key: token };
}

export function maskFeishuKey(token) {
  const t = String(token || '');
  if (!t) return '';
  if (t.length <= 8) return '****';
  return `${t.slice(0, 4)}****${t.slice(-4)}`;
}
