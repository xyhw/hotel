// src/aibot/outbound.mjs
// aibot 出站:把告警内容通过连接池主动推送到群(aibot_send_msg / sendMessage)。
// 生产路径由 alertService 的 defaultPushDeps 调用;连接不存在/未激活时返回 ok:false,不抛异常。

import { getAibotPool } from './connectionPool.mjs';

// markdown 主动推送 payload(aibot_send_msg:chat_type 2=群聊)
export function buildAlertCardPayload(binding, alert) {
  return {
    chatid: binding.chatid,
    chat_type: 2,
    msgtype: 'markdown',
    markdown: { content: alert.content },
  };
}

export async function sendAibotAlertCard(binding, alert, { pool = getAibotPool() } = {}) {
  if (binding?.status !== 'active' || !binding?.chatid) {
    return { ok: false, error: '绑定未激活(群未绑定或状态非 active)' };
  }
  const client = pool.get(binding.botId);
  if (!client) {
    return { ok: false, error: `机器人 ${binding.botId} 连接未建立` };
  }
  const payload = buildAlertCardPayload(binding, alert);
  let res;
  try {
    res = await client.sendMessage(payload.chatid, { msgtype: payload.msgtype, markdown: payload.markdown });
  } catch (err) {
    return { ok: false, error: `aibot 推送异常: ${err.message}` };
  }
  if (res?.errcode === 0) return { ok: true };
  return { ok: false, error: `aibot 推送失败(errcode=${res?.errcode}): ${res?.errmsg || '未知错误'}` };
}
