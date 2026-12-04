// 飞书机器人「链接版/纯文字版」双里程碑（2026-10-26 用户拍板：加链接与不加链接
// 两个版本随时可回滚）。
//
// 回滚双保险：
// ① 运行时开关 env AIBOT_H5_LINKS（默认 1=链接版；0/false/off=纯文字版）——
//    改 env + pm2 restart hotelradar-aibot 即回退，秒级、无需发版；
// ② git 里程碑 tag：aibot-v1-plain（纯文字基线 d8bf2a2）/ aibot-v2-links（链接版）。
//
// 范围：开关只管「业务详情深链」（建议/告警/竞对/概览/携程绑定状态）；
// 免密登录链接（createMagicLoginToken，d8bf2a2）是独立功能，不受此开关影响。
// 约束：每条回执 ≤1 个链接——回执已含链接（如携程死态提示）时不再追加。
import { getFrontendBaseUrl } from '../services/authMail.mjs';

const OFF_VALUES = new Set(['0', 'false', 'off']);

export function isH5LinksEnabled() {
  const v = String(process.env.AIBOT_H5_LINKS ?? '').trim().toLowerCase();
  if (v === '') return true; // 默认链接版
  return !OFF_VALUES.has(v);
}

let cachedBase = null;
let cachedAt = 0;

// H5 域名：env 优先（测试短路，不碰 DB）；未设则走 authMail 统一来源
// （DB 邮件配置 frontendBaseUrl > env > 默认），60 秒 TTL 缓存。
async function getH5Base() {
  const envBase = String(process.env.H5_BASE_URL || process.env.FRONTEND_H5_BASE_URL || process.env.APP_BASE_URL || '').trim();
  if (envBase) return envBase.replace(/\/$/, '');
  if (cachedBase && Date.now() - cachedAt < 60_000) return cachedBase;
  try {
    cachedBase = String((await getFrontendBaseUrl()) || '').replace(/\/$/, '');
  } catch {
    cachedBase = 'http://127.0.0.1:5174';
  }
  cachedAt = Date.now();
  return cachedBase;
}

export function __resetH5LinksCacheForTest() {
  cachedBase = null;
  cachedAt = 0;
}

export async function buildH5DeepLink(path, query = {}) {
  const base = await getH5Base();
  const entries = Object.entries(query).filter(([, v]) => v != null && v !== '');
  if (!entries.length) return `${base}${path}`;
  return `${base}${path}?${new URLSearchParams(entries).toString()}`;
}

// 业务深链免密化（2026-10-27）：
// 早前业务回执尾部只拼裸深链（/decision/ai/xxx），用户在飞书里点开时本地无登录态，
// 被路由守卫踢回 /login——「点进去还要登录一次」体验断层。
// 现在改为拼 `/auth/callback?token=<magic>&redirect=<目标路径>`：点开即免密落地目标页。
// token 复用 magicAuthService 的 HMAC 专属签名（24h 内可反复点、防篡改、仅飞书内可用）。
export async function buildMagicDeepLink({ userId, openId, path, query } = {}) {
  const base = await getH5Base();
  const entries = Object.entries(query || {}).filter(([, v]) => v != null && v !== '');
  const target = entries.length ? `${path}?${new URLSearchParams(entries).toString()}` : path;
  const { createFeishuMagicToken } = await import('../services/magicAuthService.mjs');
  const token = createFeishuMagicToken({ userId: String(userId), openId: String(openId || '') });
  // base 来自 env/DB 配置，可能是畸形值——集中抛错并带上目标路径便于定位
  let url;
  try {
    url = new URL(`${base}/auth/callback`);
  } catch (err) {
    throw new Error(`H5 域名配置无效（免密深链 ${path}）: ${err?.message || err}`);
  }
  url.searchParams.set('token', token);
  url.searchParams.set('redirect', target);
  return url.toString();
}

// ≤1 链接约束：回执已含任何 markdown 超链则不再追加
const HAS_LINK = /\]\(https?:\/\//;

export async function appendH5Link(content, { label, path, query, userId, openId } = {}) {
  const text = String(content || '');
  if (!isH5LinksEnabled()) return text;
  if (!label || !path) return text;
  if (HAS_LINK.test(text)) return text;
  const url = userId
    ? await buildMagicDeepLink({ userId, openId, path, query })
    : await buildH5DeepLink(path, query);
  return `${text}\n\n👉 [${label}](${url})`;
}

// 意图 → H5 详情页映射（P0 四类；其余意图不加链接，保持克制）
export function intentDetailLink(intent, { hotelId } = {}) {
  switch (intent) {
    case 'advice':
    case 'advice_review':
      return hotelId ? { path: `/decision/ai/${encodeURIComponent(hotelId)}`, label: '查看完整建议报告' } : null;
    case 'alerts':
      return { path: '/decision', label: '去处理告警' };
    case 'competitor':
      return { path: '/circle', label: '查看竞争圈地图' };
    case 'overview':
      return hotelId ? { path: '/hotel', query: { h: hotelId }, label: '查看门店工作台' } : null;
    default:
      return null;
  }
}

// 「暂无数据」类回执不带链接——让用户「去处理」一个空列表很奇怪。
// 注意用完整短语而非宽泛词：概览正常态含「今日无告警」，不能误伤；
// 告警空态是「最近无告警」，竞对空态是「还没采到对手价格」。
const EMPTY_CONTENT = /暂无|最近无告警|没采到|还没生成/;

export async function appendIntentDetailLink(content, intent, { hotelId, userId, openId } = {}) {
  const text = String(content || '');
  if (!isH5LinksEnabled()) return text;
  if (EMPTY_CONTENT.test(text)) return text;
  const link = intentDetailLink(intent, { hotelId });
  if (!link) return text;
  // 有 userId 即走免密深链（点开直接落地目标页，不再要求登录）
  return appendH5Link(text, { ...link, userId, openId });
}

// 测试钩子：单测直接断言意图映射
appendIntentDetailLink._map = intentDetailLink;
