// src/feishu/menuHandler.mjs
// 飞书机器人自定义菜单事件处理（2026-10-28，2026-10-29 修订）。
//
// 设计要点：菜单项类型选「推送事件」，event_key 直接填**指令文本**（如「登录」「概览」）。
// 收到事件后合成一条 im.message.receive_v1 形态的**单聊文本消息事件**，交给
// handleFeishuMessageEvent —— 完整复用消息链路的飞书身份适配（openId→userId）、
// 指令路由、回执推送。好处：
//   ① 零重复实现：新增指令自动被菜单支持；
//   ② 身份解析与真实消息完全一致（第一版直接调 handleSingleChat 绕过了飞书适配层，
//      导致登录指令走到「请绑定账号」分支，2026-10-29 真机实测定稿此架构）；
//   ③ 拿到动态免密链接：点「🔑 网页版」等价于发「登录」。
//
// 为什么不选「跳转至指定链接」：静态 URL 无法携带动态免密凭证；且菜单打开的页面不属于
// 网页应用上下文，requestAccess 会失败（飞书客户端直接弹「授权失败」，2026-10-27 实测）。
//
// 事件形态兼容：长连接回调的 data 已解包（operator/event_key 在顶层，2026-10-29 真机实测）；
// webhook 回调则是 {schema, header, event:{…}} 包装。两种都接。

import { handleFeishuMessageEvent } from './eventRouter.mjs';

/**
 * 处理 application.bot.menu_v6 事件
 * @param {string} appId 飞书应用 App ID（事件来源）
 * @param {object} data 事件体（长连接解包态或 webhook 包装态）
 * @param {object} [options] 透传给 handleFeishuMessageEvent（deps/sendReply 可覆盖，测试用）
 * @returns {Promise<{ok:boolean, replied?:boolean, eventKey?:string, skipped?:string, error?:string}>}
 */
export async function handleFeishuBotMenuEvent(appId, data, options = {}) {
  try {
    const event = data?.event || data || {};
    const openId = String(event?.operator?.operator_id?.open_id || '').trim();
    const eventKey = String(event?.event_key || '').trim();

    if (!openId) return { ok: false, skipped: 'missing_open_id' };
    if (!eventKey) return { ok: false, skipped: 'missing_event_key' };

    // 合成 im.message.receive_v1 形态的单聊文本消息：event_key 即「用户说的话」。
    // message_id 唯一（菜单事件无真实 message_id，不参与消息幂等去重）。
    const syntheticMessageEvent = {
      sender: { sender_type: 'user', sender_id: { open_id: openId } },
      message: {
        message_id: `menu_${Number(event?.timestamp) || Date.now()}_${openId.slice(-6)}`,
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text: eventKey }),
      },
    };

    const handle = options.handleFeishuMessageEvent || handleFeishuMessageEvent;
    const r = await handle(appId, syntheticMessageEvent, {
      deps: options.deps,
      sendReply: options.sendReply,
    });
    return { ok: true, replied: !!r?.handled, eventKey, result: r };
  } catch (err) {
    console.error('[feishuMenu] 菜单事件处理异常:', err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  }
}
