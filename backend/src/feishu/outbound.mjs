// src/feishu/outbound.mjs
// 飞书应用单聊出站：调用飞书开放平台 im/v1/messages 给用户发消息。
// 对齐 aibot/outbound.mjs 的契约（{ ok: boolean, error?: string }），便于上层抹平通道差异。
// 官方规范:
//   - POST https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=open_id
//   - header: Authorization: Bearer <tenant_access_token>
//   - body: { receive_id, msg_type: 'text'|'interactive', content: JSON.stringify(...) }
//   - 限制: text ≤ 150KB, 卡片 ≤ 30KB; 频率限制 230020 (进程内 5 条/秒限流兜底)
// 凭证解析优先级：显式 token > appSecret > DB 兑底（FeishuApp 集合，超管集中托管）

import { getTenantAccessToken } from '../services/feishuTokenService.mjs';
import FeishuApp from '../models/FeishuApp.mjs';

// 兑底取 secret 缓存（避免每次发消息都查库；凭证变更频率极低）
let secretLoader = null;
/**
 * 测试钩子：注入/清除 DB secret 加载器
 */
export function setFeishuSecretLoaderForTest(impl) {
  secretLoader = impl;
}
async function loadSecretFromDb(appId) {
  if (typeof secretLoader === 'function') return secretLoader(appId);
  try {
    const app = await FeishuApp.findOne({ appId }).select('+appSecret').lean();
    return app?.appSecret || null;
  } catch {
    return null;
  }
}

const FEISHU_MESSAGE_URL = 'https://open.feishu.cn/open-apis/im/v1/messages';

// ---- 限流：按 (appId + openId) 维度滑动窗口，最多 5 条/秒 ----
const rateBuckets = new Map();
const RATE_LIMIT_PER_SEC = 5;
function isRateLimited(key, now = Date.now()) {
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < 1000);
  if (arr.length >= RATE_LIMIT_PER_SEC) {
    rateBuckets.set(key, arr);
    return true;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  return false;
}
export function resetFeishuOutboundRateForTest() {
  rateBuckets.clear();
}

// ---- 卡片 markdown 语法适配 ----
// 飞书卡片 markdown element 支持加粗(**)、链接([a](b))、列表(- / 1.)；
// 分割线 --- 渲染不稳定，统一替换为全角破折号。
export function formatForFeishuCard(content) {
  if (!content) return '';
  return String(content)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (/^-{3,}\s*$/.test(line) ? '—————————' : line))
    .join('\n');
}

// 构造 interactive 卡片 payload（schema 2.0，markdown 元素）。
// buttons（2026-11-04 优化 3）：[{ text: '💰 今日房价', command: '价格' }]，非空时追加 body.actions
//（tag=action 的 button 列表，value={command}，点击触发 card.action.trigger 事件）。
export function buildFeishuCardContent({ content, title, buttons } = {}) {
  const text = formatForFeishuCard(String(content || ''));
  const lines = text.split('\n');
  let cardTitle = String(title || '').trim();
  if (!cardTitle && lines.length) {
    cardTitle = lines[0].replace(/\*\*([^*]*)\*\*/g, '$1').trim();
  }
  if (!cardTitle) cardTitle = 'HotelRadar 通知';

  // 正文首行若与标题完全重复则剥除，避免标题和正文双重显示
  const bodyLines = cardTitle === lines[0].replace(/\*\*([^*]*)\*\*/g, '$1').trim() ? lines.slice(1) : lines;
  const bodyText = bodyLines.join('\n').trim();

  const safeButtons = (Array.isArray(buttons) ? buttons : [])
    .filter((b) => b && String(b.text || '').trim() && String(b.command || '').trim())
    .slice(0, 8) // 飞书单卡片按钮上限守护，超出截断
    .map((b) => ({
      tag: 'button',
      text: { tag: 'plain_text', content: String(b.text).slice(0, 20) },
      type: 'default',
      value: { command: String(b.command) },
    }));

  const body = {
    elements: bodyText
      ? [{ tag: 'markdown', content: bodyText }]
      : [{ tag: 'markdown', content: cardTitle.slice(0, 100) }],
  };
  if (safeButtons.length) {
    body.actions = [{ tag: 'action', actions: safeButtons }];
  }

  return {
    schema: '2.0',
    header: {
      title: { tag: 'plain_text', content: cardTitle.slice(0, 100) },
      template: 'blue',
    },
    body,
  };
}

// 测试钩子
let injectedFetch = null;
export function setFeishuOutboundFetchForTest(impl) {
  injectedFetch = impl;
}

/**
 * 解析目标应用的 tenant_access_token（显式 token > appSecret > 调用方回调 > DB 兑底）
 * postMessage 与图片上传共用；失败返回 { ok: false, error }，绝不抛异常。
 */
async function resolveTargetToken(target, opts = {}) {
  const { appId, appSecret, token: explicitToken } = target || {};
  if (explicitToken) return { ok: true, token: explicitToken };
  if (!appSecret && typeof opts.getSecret === 'function') {
    // 允许调用方通过 getSecret 回调动态拉取
    const s = await opts.getSecret(appId);
    if (s) target.appSecret = s;
  }
  if (!target.appSecret && appId) {
    // 出站调用点（eventRouter/告警/播报/日报/分发器）只传 {appId, openId}：
    // 凭证统一由运营方超管录入 FeishuApp 集合，这里从 DB 兑底取 secret。
    const s = await loadSecretFromDb(appId);
    if (s) target.appSecret = s;
  }
  const tokRes = await getTenantAccessToken(appId, target.appSecret, opts);
  if (!tokRes.ok) return { ok: false, error: `获取飞书凭据失败: ${tokRes.error}` };
  return { ok: true, token: tokRes.token };
}

/**
 * 底层统一发送方法
 * @param {object} target { appId, appSecret?, token?, openId }
 * @param {string} msgType 'text' | 'interactive' | 'image'
 * @param {string} contentJsonStr JSON 序列化后的字符串（飞书 API 硬性要求）
 * @param {object} [opts]
 * @returns {Promise<{ ok: boolean, messageId?: string, error?: string }>}
 */
async function postMessage(target, msgType, contentJsonStr, opts = {}) {
  const { appId, token: explicitToken, openId } = target || {};
  if (!openId) return { ok: false, error: '缺少接收者 openId' };
  if (!appId && !explicitToken) return { ok: false, error: '缺少 appId 或 token' };

  const rateKey = `${appId || 'tok'}:${openId}`;
  if (isRateLimited(rateKey)) {
    return { ok: false, error: '发送过快，已触发单用户 5 条/秒限流保护' };
  }

  const tokRes = await resolveTargetToken(target, opts);
  if (!tokRes.ok) return tokRes;
  const token = tokRes.token;

  const impl = opts.fetchImpl || injectedFetch || fetch;
  const url = `${FEISHU_MESSAGE_URL}?receive_id_type=open_id`;
  let res;
  try {
    res = await impl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        receive_id: openId,
        msg_type: msgType,
        content: contentJsonStr,
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    return { ok: false, error: `请求飞书发送消息网络失败: ${err.message}` };
  }

  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: `飞书发送响应非 JSON (HTTP ${res.status})` };
  }

  if (body?.code === 0) {
    return { ok: true, messageId: body?.data?.message_id };
  }

  const code = body?.code;
  const msg = body?.msg || '未知错误';
  if (code === 230020) return { ok: false, error: `触发飞书频率限制(230020): ${msg}` };
  if (code === 230001) return { ok: false, error: `飞书参数错误(230001): ${msg}` };
  return { ok: false, error: `飞书发送消息失败(code=${code}): ${msg}` };
}

/**
 * 发送纯文本单聊消息（告警线等）
 * @param {object} target { appId, appSecret?, token?, openId }
 * @param {object} payload { content: string }
 * @param {object} [opts]
 */
export async function sendFeishuUserText(target, { content } = {}, opts = {}) {
  const text = String(content || '');
  if (!text) return { ok: false, error: '消息内容为空' };
  const contentStr = JSON.stringify({ text });
  return postMessage(target, 'text', contentStr, opts);
}

/**
 * 发送卡片 markdown 单聊消息（采集播报 / AI 日报）
 * @param {object} target { appId, appSecret?, token?, openId }
 * @param {object} payload { content: string, title?: string }
 * @param {object} [opts]
 */
export async function sendFeishuUserMarkdown(target, { content, title, buttons } = {}, opts = {}) {
  const card = buildFeishuCardContent({ content, title, buttons });
  const contentStr = JSON.stringify(card);
  return postMessage(target, 'interactive', contentStr, opts);
}

const FEISHU_IMAGE_UPLOAD_URL = 'https://open.feishu.cn/open-apis/im/v1/images';

/**
 * 上传图片素材为消息图，返回 image_key
 * 官方规范: POST /open-apis/im/v1/images（multipart: image_type=message + image 二进制；≤10MB）
 */
async function uploadImageForMessage(target, buffer, opts = {}) {
  const tokRes = await resolveTargetToken(target, opts);
  if (!tokRes.ok) return tokRes;
  const impl = opts.fetchImpl || injectedFetch || fetch;
  const form = new FormData();
  form.append('image_type', 'message');
  form.append('image', new Blob([buffer]), 'qrcode.png');
  let res;
  try {
    res = await impl(FEISHU_IMAGE_UPLOAD_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokRes.token}` },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    return { ok: false, error: `请求飞书上传图片网络失败: ${err.message}` };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: `飞书上传图片响应非 JSON (HTTP ${res.status})` };
  }
  if (body?.code === 0 && body?.data?.image_key) return { ok: true, imageKey: body.data.image_key };
  return { ok: false, error: `飞书上传图片失败(code=${body?.code}): ${body?.msg || '未知错误'}` };
}

/**
 * 发送图片单聊消息（携程登录二维码等）
 * 对齐 aibot/outbound.mjs 的 sendAibotUserImageMsg 契约：入参 { imageBase64 }，返回 { ok, messageId?, error? }
 * @param {object} target { appId, appSecret?, token?, openId }
 * @param {object} payload { imageBase64: string }
 * @param {object} [opts]
 */
export async function sendFeishuUserImage(target, { imageBase64 } = {}, opts = {}) {
  const { openId } = target || {};
  if (!openId) return { ok: false, error: '缺少接收者 openId' };
  const b64 = String(imageBase64 || '');
  if (!b64) return { ok: false, error: '图片内容为空' };
  let buffer;
  try {
    buffer = Buffer.from(b64, 'base64');
  } catch {
    return { ok: false, error: '图片 base64 解析失败' };
  }
  if (!buffer.length) return { ok: false, error: '图片内容为空' };
  const up = await uploadImageForMessage(target, buffer, opts);
  if (!up.ok) return up;
  return postMessage(target, 'image', JSON.stringify({ image_key: up.imageKey }), opts);
}
