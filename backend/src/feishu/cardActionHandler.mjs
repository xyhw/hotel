// src/feishu/cardActionHandler.mjs
// 飞书卡片按钮点击事件（card.action.trigger）处理：
//   解析按钮 value.command（指令文本）→ 合成 im.message.receive_v1 形态的单聊消息
//   → 复用 handleFeishuMessageEvent 既有链路（身份、意图、回执全套零改动）。
// 与 menuHandler 同构（菜单事件也是合成消息），区别仅在事件源与字段提取。
import { handleFeishuMessageEvent } from './eventRouter.mjs';

export async function handleFeishuCardActionEvent(appId, data, options = {}) {
  try {
    const event = data?.event || data || {};
    const openId = String(event?.operator?.operator_id?.open_id || '').trim();
    const command = String(event?.action?.value?.command || '').trim();

    if (!openId) return { ok: false, skipped: 'missing_open_id' };
    if (!command) return { ok: false, skipped: 'missing_command' };

    // 合成单聊文本消息：command 即「用户说的话」（卡片按钮无真实 message_id，不参与幂等去重）
    const syntheticMessageEvent = {
      sender: { sender_type: 'user', sender_id: { open_id: openId } },
      message: {
        message_id: `card_${Number(event?.timestamp) || Date.now()}_${openId.slice(-6)}`,
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text: command }),
      },
    };

    const handle = options.handleFeishuMessageEvent || handleFeishuMessageEvent;
    const r = await handle(appId, syntheticMessageEvent, {
      deps: options.deps,
      sendReply: options.sendReply,
    });
    return { ok: true, replied: !!r?.handled, command, result: r };
  } catch (err) {
    console.error('[feishuCardAction] 卡片按钮事件处理异常:', err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  }
}
