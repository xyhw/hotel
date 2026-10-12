// src/services/wecomBotService.mjs
// 企业微信群机器人 webhook 推送通道。
// 官方文档: https://developer.work.weixin.qq.com/document/path/99110
// 关键约束:
//   - 每个机器人(webhook key)发送上限 20 条/分钟,需进程内限流兜底
//   - webhook key 等同密码:泄漏即可向该群发消息;机器人无任何数据访问权限
//   - text/markdown 消息支持 <@userid> 扩展语法;text 另支持 mentioned_mobile_list 手机号 @
//   - errcode 9499 = key 失效;HTTP 450 / errcode 45002 = 频率超限

import { createHash } from 'node:crypto';

const WECOM_BOT_WEBHOOK_BASE = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send';
export const WECOM_BOT_MAX_PER_MIN = 20;

// ---- 限流:进程内滑动窗口,按 key 维度(每机器人 20/min,官方硬限) ----
const rateBuckets = new Map(); // key -> 最近 60s 内已发送的时间戳数组
function rateLimited(key, now = Date.now()) {
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < 60_000);
  if (arr.length >= WECOM_BOT_MAX_PER_MIN) {
    rateBuckets.set(key, arr);
    return true;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  return false;
}
export function resetWecomBotRateStateForTest() {
  rateBuckets.clear();
}

// ---- 错误分类:返回稳定 errorType,供告警回写与前端提示使用 ----
export function classifyWecomBotError(status, body) {
  const errcode = body?.errcode;
  const errmsg = String(body?.errmsg || '');
  if (errcode === 9499 || errcode === 9300 || /invalid webhook url/i.test(errmsg)) return 'invalid_key';
  if (status === 450 || errcode === 45002 || errcode === 45009) return 'rate_limited';
  if (typeof errcode === 'number' && errcode !== 0) return 'api_error';
  if (status !== 200) return 'http_error';
  return 'unknown';
}

// 测试钩子:允许路由级集成测试注入 stub fetch,避免真发企微请求。
// 生产代码不调用;不设靕时行为完全不变。
let injectedFetch = null;
export function setWecomBotFetchForTest(impl) {
  injectedFetch = impl;
}

// ---- 发送核心:构造 payload 并 POST webhook ----
async function postWebhook(key, payload, { fetchImpl } = {}) {
  const impl = fetchImpl || injectedFetch || fetch;
  const k = String(key || '').trim();
  if (!k) return { success: false, errorType: 'invalid_key', error: 'webhook key 为空' };
  if (rateLimited(k)) {
    return { success: false, errorType: 'rate_limited', error: '已超过该机器人 20 条/分钟限制,请稍后重试或另建机器人分摊' };
  }
  const url = `${WECOM_BOT_WEBHOOK_BASE}?key=${encodeURIComponent(k)}`;
  let res;
  try {
    res = await impl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    return { success: false, errorType: 'network_error', error: `请求企业微信失败: ${err.message}` };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { success: false, errorType: 'bad_response', error: `企业微信响应非 JSON(HTTP ${res.status})` };
  }
  if (body?.errcode === 0) return { success: true };
  const errorType = classifyWecomBotError(res.status, body);
  return { success: false, errorType, error: `企微推送失败(errcode=${body?.errcode}): ${body?.errmsg || '未知错误'}` };
}

export async function sendWecomBotText(key, { content, mentionedMobileList = [] } = {}, opts = {}) {
  const text = { content: String(content || '') };
  if (Array.isArray(mentionedMobileList) && mentionedMobileList.length) {
    text.mentioned_mobile_list = mentionedMobileList;
  }
  return postWebhook(key, { msgtype: 'text', text }, opts);
}

export async function sendWecomBotMarkdown(key, { content } = {}, opts = {}) {
  return postWebhook(key, { msgtype: 'markdown', markdown: { content: String(content || '') } }, opts);
}

// ---- image 消息:扫码/截图等图片推送 ----
// 企微 webhook image 消息要求 base64 + md5(原始字节的 md5);base64 需 < 2MB。
// 参考:https://developer.work.weixin.qq.com/document/path/91770#image%E7%B1%BB%E5%9E%8B

// 输入 buffer → { base64, md5 };输入 { base64, md5 } 原样透传(便于测试直接构造)
export function buildImagePayload(input) {
  if (Buffer.isBuffer(input)) {
    const md5 = createHash('md5').update(input).digest('hex');
    return { base64: input.toString('base64'), md5 };
  }
  const b64 = String(input?.base64 || '');
  if (!b64) return null;
  const md5 = String(input?.md5 || '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(md5)) return null;
  return { base64: b64, md5 };
}

export async function sendWecomBotImage(key, input, opts = {}) {
  const img = buildImagePayload(input);
  if (!img) return { success: false, errorType: 'bad_payload', error: '图片消息需 buffer 或 { base64, md5 }' };
  return postWebhook(key, { msgtype: 'image', image: img }, opts);
}

// 绑定验证消息:用户在 H5 粘贴 key 后立即发送,群内亲见才算绑定成功
export async function sendWecomBotTestMessage(key, { nickname = '' } = {}, opts = {}) {
  const content = `✅ HotelRadar 告警绑定成功${nickname ? `,欢迎 ${nickname}` : ''}。\n后续价格/库存告警将实时推送到本群。`;
  return sendWecomBotText(key, { content }, opts);
}

// 分店群通知连通性测试:用户在「配置通知」里点「发送测试」时调用。
// 带酒店名与时间戳,便于群内确认“哪个店的通道、何时打通”。
export async function sendGroupBindingTestMessage(key, { hotelName = '', botLabel = '' } = {}, opts = {}) {
  const ts = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  const content = [
    '✅ 群通知配置成功',
    hotelName ? `🏨 门店: ${hotelName}` : '',
    `🕐 时间: ${ts}`,
    '本群将接收该门店的价格/库存告警推送。',
    botLabel ? `需要与系统互动，请在群里 @「${botLabel}」后发送指令。` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return sendWecomBotText(key, { content }, opts);
}

// ---- 告警文案构造 ----
// 告警线走 webhook text(支持 @手机号),text 消息不渲染 markdown:
// 不用 ** 加粗、不用 ---;层级靠 emoji +【】标题;详情按「每指标一行」拆开,
// 避免多指标挤在一行里混成一坨(此前 detail 拼成长串导致群内错乱)。
const WECOM_ALERT_TYPE_LABEL = {
  price_change: '价格告警',
  stock_low: '库存告警',
  sold_out: '售罄告警',
  weekend_surge: '周末溢价告警',
  competitor_price: '竞对价格告警',
  competitor_opportunity: '竞对机会告警',
  custom: '系统告警',
};
const SEVERITY_EMOJI = { low: '🟢', medium: '🟡', high: '🔴' };

export function buildWecomAlertContent({ type, severity, title, detail, actionUrl } = {}) {
  const emoji = SEVERITY_EMOJI[severity] || '🟡';
  const label = WECOM_ALERT_TYPE_LABEL[type] || '系统告警';
  const parts = [`${emoji}【${label}】`, title || ''];
  if (detail) {
    // 详情拆行:以「 / 」分隔的多指标逐行展示,避免长串挤在一行里错乱
    const items = String(detail).split(' / ').map((s) => s.trim()).filter(Boolean);
    if (items.length > 1) {
      parts.push(`📊 ${items[0]}`);
      parts.push(...items.slice(1).map((s) => `　 ${s}`));
    } else {
      parts.push(`📊 ${detail}`);
    }
  }
  if (actionUrl) parts.push(`🔗 前往查看: ${frontendUrl(actionUrl)}`);
  return parts.join('\n');
}

export function frontendUrl(path) {
  const base = (process.env.H5_BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');
  if (!path) return base;
  return /^https?:\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

// ---- key 归一化与脱敏 ----
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 接受完整 webhook URL 或纯 key 两种形态,统一归一化为纯 key;空串代表解绑
export function normalizeWecomBotKey(input) {
  const s = String(input || '').trim();
  if (!s) return { error: null, key: '' };
  let key = s;
  if (/^https?:\/\//i.test(s)) {
    try {
      key = new URL(s).searchParams.get('key') || '';
    } catch {
      return { error: 'webhook 地址格式不正确', key: '' };
    }
  }
  key = key.trim();
  if (!UUID_RE.test(key)) return { error: 'webhook key 格式不正确:应为 36 位 UUID 或完整 webhook 地址', key: '' };
  return { error: null, key };
}

export function maskWecomBotKey(key) {
  const k = String(key || '');
  if (!k) return '';
  if (k.length <= 8) return '****';
  return `${k.slice(0, 4)}****${k.slice(-4)}`;
}
