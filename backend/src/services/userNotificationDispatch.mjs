// src/services/userNotificationDispatch.mjs
// 用户私聊通知统一分发器（双通道：企微 / 飞书）：
// 用于告警单聊兜底/双推、采集播报 every 模式单聊腿、AI 日报单聊 digest。
// 规则：
//   1. 根据 userId 查找 active 单聊身份（按 updatedAt 倒序取最新一条）
//   2. 若为企微身份（platform='wecom' 或未设），走 aibot/outbound（经桥连接企微长连接）
//   3. 若为飞书身份（platform='feishu'），走 feishu/outbound（im/v1/messages 发送给 feishuOpenId）
//   4. 返回统一结构 { ok: boolean, channel: 'wecom'|'feishu', error?: string }

import AibotIdentity from '../models/AibotIdentity.mjs';
import AibotBot from '../models/AibotBot.mjs';
import FeishuApp from '../models/FeishuApp.mjs';
import { sendAibotUserMsg } from '../aibot/outbound.mjs';
import { sendFeishuUserText, sendFeishuUserMarkdown } from '../feishu/outbound.mjs';
import { formatForAibot } from './wecomFormat.mjs';

/**
 * 查询指定用户的活跃单聊身份（附带 botId 或 appId 供发送使用）
 * @param {string|ObjectId} userId
 * @returns {Promise<object|null>}
 */
export async function findActiveUserIdentity(userId) {
  if (!userId) return null;
  const identity = await AibotIdentity.findOne({ userId, status: 'active' })
    .sort({ updatedAt: -1 })
    .lean();
  if (!identity) return null;

  if (identity.platform === 'feishu') {
    if (!identity.feishuAppRef || !identity.feishuOpenId) return null;
    const app = await FeishuApp.findById(identity.feishuAppRef).select('appId status').lean();
    if (!app || app.status !== 'active') return null;
    return {
      ...identity,
      platform: 'feishu',
      appId: app.appId,
      openId: identity.feishuOpenId,
      tenantKey: identity.feishuTenantKey,
    };
  }

  // 默认企微
  if (!identity.botRef || !identity.wecomUserid) return null;
  const bot = await AibotBot.findById(identity.botRef).select('botId status').lean();
  if (!bot || bot.status !== 'active') return null;
  return {
    ...identity,
    platform: 'wecom',
    botId: bot.botId,
    userid: identity.wecomUserid,
  };
}

/**
 * 查询用户的**全部**活跃单聊身份（双平台并存时返回多条）。
 *
 * 2026-10-17 实测发现：H5 文案承诺「企微和飞书都能收到你的告警了」，
 * 但 findActiveUserIdentity 只取 updatedAt 最新一条——后配的平台会把先配的挤掉，
 * 另一个平台永远收不到，而用户以为双通道都在工作。本函数供通知扇出使用。
 * @param {string|ObjectId} userId
 * @returns {Promise<object[]>} 已解析身份数组（含 appId/openId 或 botId/userid）
 */
export async function findAllActiveUserIdentities(userId) {
  if (!userId) return [];
  const rows = await AibotIdentity.find({ userId, status: 'active' })
    .sort({ updatedAt: -1 })
    .lean();
  const out = [];
  for (const identity of rows) {
    if (identity.platform === 'feishu') {
      if (!identity.feishuAppRef || !identity.feishuOpenId) continue;
      const app = await FeishuApp.findById(identity.feishuAppRef).select('appId status').lean();
      if (!app || app.status !== 'active') continue; // 应用停用/删除 → 该平台暂不可用
      out.push({
        ...identity,
        platform: 'feishu',
        appId: app.appId,
        openId: identity.feishuOpenId,
        tenantKey: identity.feishuTenantKey,
      });
      continue;
    }
    if (!identity.botRef || !identity.wecomUserid) continue;
    const bot = await AibotBot.findById(identity.botRef).select('botId status').lean();
    if (!bot || bot.status !== 'active') continue;
    out.push({
      ...identity,
      platform: 'wecom',
      botId: bot.botId,
      userid: identity.wecomUserid,
    });
  }
  return out;
}

/**
 * 向一组已解析身份扇出发送（双平台并存时各发一份，内容单源不重复拼文案）。
 * @param {object[]} identities findAllActiveUserIdentities 的结果
 * @param {object} payload { content: string, title?: string }
 * @param {object} [deps] 可注入 sendRichByTarget 便于测试
 * @returns {Promise<{ok:boolean, channels:string[], failures:{platform:string,error?:string}[], skipped?:string}>}
 */
export async function sendRichToIdentities(identities, payload, deps = {}) {
  const list = Array.isArray(identities) ? identities.filter(Boolean) : [];
  if (!list.length) {
    return { ok: false, channels: [], failures: [], skipped: 'no_private_identity' };
  }
  const send = deps.sendRichByTarget || sendRichByTarget;
  const results = await Promise.all(list.map(async (identity) => {
    const isFeishu = !!(identity.appId && identity.openId);
    const platform = isFeishu ? 'feishu' : 'wecom';
    const target = isFeishu
      ? { appId: identity.appId, openId: identity.openId }
      : { botId: identity.botId, userid: identity.wecomUserid };
    try {
      const r = await send(target, payload);
      return { platform, ok: r?.ok === true, error: r?.error };
    } catch (err) {
      return { platform, ok: false, error: err?.message || '发送异常' };
    }
  }));
  const channels = results.filter((r) => r.ok).map((r) => r.platform);
  const failures = results.filter((r) => !r.ok).map((r) => ({ platform: r.platform, error: r.error }));
  return { ok: channels.length > 0, channels, failures };
}

/**
 * 向用户发送单聊文本消息（告警线等）
 * @param {object} identity 已解析的身份对象（或 userId，传入 userId 时自动调用 findActiveUserIdentity）
 * @param {object} payload { content: string }
 * @param {object} [deps] 允许测试注入
 */
export async function sendUserDirectMessage(identityOrUserId, { content } = {}, deps = {}) {
  const findFn = deps.findActiveUserIdentity || findActiveUserIdentity;
  let identity = identityOrUserId;
  if (!identity?.platform) {
    identity = await findFn(identityOrUserId);
  }
  if (!identity) {
    return { ok: false, error: '用户未配对任何活跃的机器人单聊身份' };
  }

  if (identity.platform === 'feishu') {
    const sendFn = deps.sendFeishuUserText || sendFeishuUserText;
    const r = await sendFn(
      { appId: identity.appId, openId: identity.openId },
      { content },
    );
    return { ok: r.ok, channel: 'feishu', error: r.error };
  }

  const sendFn = deps.sendAibotUserMsg || sendAibotUserMsg;
  const r = await sendFn(
    { botId: identity.botId, userid: identity.userid },
    { content },
  );
  return { ok: r.ok, channel: 'wecom', error: r.error };
}

/**
 * 向用户发送单聊 Markdown/富文本卡片消息（采集播报 / AI 日报）
 * @param {object} identityOrUserId
 * @param {object} payload { content: string, title?: string }
 * @param {object} [deps]
 */
export async function sendUserDirectMarkdown(identityOrUserId, { content, title } = {}, deps = {}) {
  const findFn = deps.findActiveUserIdentity || findActiveUserIdentity;
  let identity = identityOrUserId;
  if (!identity?.platform) {
    identity = await findFn(identityOrUserId);
  }
  if (!identity) {
    return { ok: false, error: '用户未配对任何活跃的机器人单聊身份' };
  }

  if (identity.platform === 'feishu') {
    const sendFn = deps.sendFeishuUserMarkdown || sendFeishuUserMarkdown;
    const r = await sendFn(
      { appId: identity.appId, openId: identity.openId },
      { content, title },
    );
    return { ok: r.ok, channel: 'feishu', error: r.error };
  }

  // 企微单聊长连接为 text 语义（formatForAibot 降级）
  const sendFn = deps.sendAibotUserMsg || sendAibotUserMsg;
  const r = await sendFn(
    { botId: identity.botId, userid: identity.userid },
    { content: formatForAibot(content) },
  );
  return { ok: r.ok, channel: 'wecom', error: r.error };
}

/**
 * 单源富文本分发器（三线统一接线点）：
 * 内容由业务层单源生成（同一份 markdown 语义文本），
 * 本函数只按 target 平台形态选择渲染方言与投递通道：
 *   - 飞书 { appId, openId } → 卡片（sendFeishuUserMarkdown，卡片 markdown 支持加粗/列表/链接）
 *   - 企微 { botId, userid }  → text（出站前过 formatForAibot 降级方言，防长连接渲染错乱）
 * 渠道差异到此为止——上层永不感知平台、永不拼双份文案。
 * @param {object} target 已解析的发送目标（飞书 { appId, openId } 或企微 { botId, userid }）
 * @param {object} payload { content: string, title?: string }
 * @param {object} [deps] 允许测试注入
 * @returns {Promise<{ ok: boolean, channel?: 'feishu'|'wecom', error?: string }>}
 */
export async function sendRichByTarget(target, { content, title } = {}, deps = {}) {
  if (!content) return { ok: false, error: '推送内容不可为空' };

  if (target?.appId && target?.openId) {
    const sendFn = deps.sendFeishuUserMarkdown || sendFeishuUserMarkdown;
    const r = await sendFn(target, { content, title });
    return { ok: r.ok, channel: 'feishu', error: r.error };
  }

  if (target?.botId && target?.userid) {
    const sendFn = deps.sendAibotUserMsg || sendAibotUserMsg;
    // 企微单聊长连接是 text 语义：markdown 富文本出站前必须降级，否则用户看到裸星号
    const r = await sendFn(target, { content: formatForAibot(content) });
    return { ok: r.ok, channel: 'wecom', error: r.error };
  }

  return { ok: false, error: '推送目标不完整或未识别（需飞书 appId+openId 或企微 botId+userid）' };
}
