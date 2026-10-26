// src/feishu/eventRouter.mjs
// 飞书入站事件路由适配器：
// 将飞书开放平台的 im.message.receive_v1 事件帧映射为 commandRouter 识别的 frameInfo 格式，
// 并通过依赖注入（deps）将身份模型操作定向到 AibotIdentity 的飞书维度字段，
// 从而以零改动 100% 原生复用现有 ~20 条单聊指令（配对口令、概览、价格、未来、告警、建议、套餐等）。

import { handleSingleChat, HANDLER_NO_REPLY, SINGLE_PAIR_GUIDE } from '../aibot/commandRouter.mjs';
import { sendFeishuUserMarkdown } from './outbound.mjs';
import AibotIdentity from '../models/AibotIdentity.mjs';
import FeishuApp from '../models/FeishuApp.mjs';

/**
 * 构造面向飞书身份模型的默认 deps 适配器
 * 将 findIdentity / findPendingIdentityByCode / activateIdentity 映射至 AibotIdentity 的 feishu 字段
 * @param {object} [baseDeps] 业务级依赖（listAllHotelsOverview, listUserHotels 等，通常由 backend 业务层注入）
 */
export function buildFeishuDeps(baseDeps = {}) {
  return {
    ...baseDeps,

    // 根据 appId + openId 查找已激活的飞书单聊身份
    findIdentity: baseDeps.findIdentity || (async (appId, openId) => {
      const app = await FeishuApp.findOne({ appId }).select('_id status').lean();
      if (!app || app.status !== 'active') return null;
      return AibotIdentity.findOne({
        platform: 'feishu',
        feishuAppRef: app._id,
        feishuOpenId: openId,
        status: 'active',
      }).lean();
    }),

    // 根据 appId + 口令哈希查找 pending 待配对身份（必须显式查出安全字段）
    findPendingIdentityByCode: baseDeps.findPendingIdentityByCode || (async (appId, codeHash) => {
      const app = await FeishuApp.findOne({ appId }).select('_id status').lean();
      if (!app || app.status !== 'active') return null;
      return AibotIdentity.findOne({
        platform: 'feishu',
        feishuAppRef: app._id,
        status: 'pending',
        identityCodeHash: codeHash,
      }).select('+identityCodeHash +identityCodeExpireAt').lean();
    }),

    // 激活身份：将 openId/unionId/tenantKey 写入并置 active
    activateIdentity: baseDeps.activateIdentity || (async (identityId, openId, extra = {}) => {
      return AibotIdentity.findByIdAndUpdate(
        identityId,
        {
          $set: {
            feishuOpenId: openId,
            feishuUnionId: extra.unionId || '',
            feishuTenantKey: extra.tenantKey || '',
            status: 'active',
            boundAt: new Date(),
            lastMsgAt: new Date(),
          },
        },
        { new: true },
      );
    }),
  };
}

/**
 * 飞书接收消息事件处理器
 * @param {string} appId 当前接收事件的应用 appId
 * @param {object} eventData 飞书 im.message.receive_v1 的完整 event 对象
 * @param {object} [options]
 * @param {object} [options.deps] 依赖注入覆盖
 * @param {function} [options.sendReply] 回复发送函数覆盖（默认走 sendFeishuUserMarkdown）
 * @returns {Promise<{ handled: boolean, reply?: string, error?: string }>}
 */
export async function handleFeishuMessageEvent(appId, eventData, options = {}) {
  const sender = eventData?.sender;
  const message = eventData?.message;

  // 1. 过滤：非用户消息不处理（防机器人自回复死循环）
  if (sender?.sender_type !== 'user') {
    console.log(`[feishuEventRouter] 跳过：非用户消息 sender_type=${sender?.sender_type} appId=${appId}`);
    return { handled: false, reason: 'not_user' };
  }

  // 2. 过滤：P0 仅处理单聊（p2p）
  if (message?.chat_type !== 'p2p') {
    console.log(`[feishuEventRouter] 跳过：非单聊 chat_type=${message?.chat_type} appId=${appId}`);
    return { handled: false, reason: 'not_p2p' };
  }

  // 3. 消息类型检查：P0 仅支持文本
  if (message?.message_type !== 'text') {
    const replyText = '👋 收到您的消息。目前我主要支持文字指令，您可以发送「帮助」或「全部门店」查看可用功能。';
    const openId = sender?.sender_id?.open_id;
    if (openId) {
      const senderFn = options.sendReply || (async (content) => {
        return sendFeishuUserMarkdown({ appId, openId }, { content });
      });
      await senderFn(replyText);
    }
    return { handled: true, reply: replyText };
  }

  // 4. 解析文本内容（飞书 content 为 JSON 序列化字符串）
  let rawText = '';
  try {
    const parsed = JSON.parse(message?.content || '{}');
    rawText = String(parsed?.text || '').trim();
  } catch {
    console.log(`[feishuEventRouter] 跳过：content 非 JSON appId=${appId}`);
    return { handled: false, reason: 'invalid_content_json' };
  }

  const openId = sender?.sender_id?.open_id;
  const unionId = sender?.sender_id?.union_id;
  const tenantKey = sender?.tenant_key;

  if (!openId) {
    return { handled: false, reason: 'missing_open_id' };
  }

  // 5. 构造 commandRouter 兼容的 frameInfo
  const frameInfo = {
    botId: appId,
    platform: 'feishu',
    feishuTenantKey: tenantKey,
    feishuUnionId: unionId,
    feishuMessageId: message?.message_id,
    feishuChatId: message?.chat_id || '', // p2p 会话信息回落的名字源（外部组织用户 contact 41050 时）
    frame: {
      body: {
        chattype: 'single',
        from: { userid: openId },
        text: { content: rawText },
      },
    },
  };

  // 6. 构造专属 deps（适配器）并调用 commandRouter
  const deps = buildFeishuDeps(options.deps || {});

  let result;
  try {
    result = await handleSingleChat(frameInfo, deps);
  } catch (err) {
    console.error('[feishuEventRouter] handleSingleChat 异常:', err);
    return { handled: false, error: err.message };
  }

  if (!result || result === HANDLER_NO_REPLY) {
    return { handled: false, reason: 'no_reply' };
  }

  // 7. 发送回复消息（默认卡片 markdown，排版精美）
  const replyContent = result.content || '';
  if (replyContent) {
    const senderFn = options.sendReply || (async (content) => {
      return sendFeishuUserMarkdown({ appId, openId }, { content });
    });
    try {
      // 发送契约：失败不抛异常、返回 { ok: false, error }，必须检查返回值，否则失败被静默吞掉
      const sendRes = await senderFn(replyContent);
      if (sendRes && sendRes.ok === false) {
        console.error(`[feishuEventRouter] 发送回复失败 appId=${appId} openId=${openId.slice(0, 8)}***: ${sendRes.error || '未知错误'}`);
        return { handled: true, reply: replyContent, sendError: sendRes.error };
      }
      console.log(`[feishuEventRouter] ✅ 已回复 appId=${appId} openId=${openId.slice(0, 8)}*** 长度=${replyContent.length}`);
    } catch (err) {
      console.error('[feishuEventRouter] 发送回复失败(异常):', err);
      return { handled: true, reply: replyContent, sendError: err.message };
    }
  }

  return { handled: true, reply: replyContent };
}

// ---- 会话访问事件：主动欢迎（机器人先开口）----
// 飞书官方推荐：订阅 p2p_chat_create（首次创建，无需新权限）或
// im.chat.access_event.bot_p2p_chat_entered_v1（每次进入，需 im:chat.access_event.bot_p2p_chat:read）
// 事件来感知「用户打开了对话框」，机器人立即主动发欢迎引导，不再等用户先说话。
// 幂等策略：进程级 Set 防重复打扰（entered 每次进会话都触发）＋ 身份检查短路老用户。
const welcomedOpenIds = new Set();

export function __resetChatWelcomeForTest() {
  welcomedOpenIds.clear();
}

/**
 * 飞书会话访问事件处理器（p2p_chat_create / bot_p2p_chat_entered）
 * @param {string} appId 应用 appId
 * @param {object} eventData 事件体（P1 裸 body 或 v2 event 包装均兼容）
 * @param {object} [options] { deps?: { findIdentity }, sendReply?: (content) => Promise }
 * @returns {Promise<{ handled: boolean, reason?: string, reply?: string }>}
 */
export async function handleFeishuChatAccessEvent(appId, eventData, options = {}) {
  // 多形态提取：P1 事件(p2p_chat_create)可能直接给 body，v2 事件包在 event 里
  const evt = eventData?.event || eventData || {};
  const operatorId = evt.operator_id || {};
  const openId = operatorId.open_id || eventData?.open_id || '';
  if (!openId) return { handled: false, reason: 'no_open_id' };

  const welcomeKey = `${appId}:${openId}`;
  if (welcomedOpenIds.has(welcomeKey)) return { handled: false, reason: 'already_welcomed' };

  // 已激活身份的老用户不推欢迎（避免打扰）；顺手记入 Set，后续 entered 事件直接短路
  const deps = buildFeishuDeps(options.deps || {});
  let existing = null;
  try {
    existing = await deps.findIdentity(appId, openId);
  } catch {
    // 身份查询瞬时失败按「无身份」处理：宁可多一次欢迎，不让新用户对着空白对话框
  }
  if (existing) {
    welcomedOpenIds.add(welcomeKey);
    return { handled: false, reason: 'identity_exists' };
  }

  welcomedOpenIds.add(welcomeKey);
  const senderFn = options.sendReply || (async (content) => {
    return sendFeishuUserMarkdown({ appId, openId }, { content });
  });
  try {
    const sendRes = await senderFn(SINGLE_PAIR_GUIDE);
    if (sendRes && sendRes.ok === false) {
      console.error(`[feishuEventRouter] 主动欢迎发送失败 appId=${appId} openId=${openId.slice(0, 8)}***: ${sendRes.error || '未知错误'}`);
      return { handled: true, reply: SINGLE_PAIR_GUIDE, sendError: sendRes.error };
    }
    console.log(`[feishuEventRouter] 📤 已向新用户主动发送欢迎 appId=${appId} openId=${openId.slice(0, 8)}***`);
  } catch (err) {
    console.error('[feishuEventRouter] 主动欢迎发送异常:', err);
    return { handled: true, reply: SINGLE_PAIR_GUIDE, sendError: err.message };
  }
  return { handled: true, reply: 'welcome_sent' };
}
