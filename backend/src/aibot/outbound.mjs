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
  // 存活检查:client 在池里但已被踢/断线时,sendMessage 也会失败且不易归因,先给明确错误。
  if (client.alive === false) {
    return { ok: false, error: `机器人 ${binding.botId} 连接已失效(等待守护进程自动重建)` };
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

// 通用 markdown 主动推送（采集播报/AI日报用；按 botId+chatid 定位，不依赖告警绑定结构）
export async function sendAibotMarkdown(target, { content }, { pool = getAibotPool() } = {}) {
  if (!target?.botId || !target?.chatid) {
    return { ok: false, error: '推送目标不完整(缺 botId 或 chatid)' };
  }
  const client = pool.get(target.botId);
  if (!client) {
    return { ok: false, error: `机器人 ${target.botId} 连接未建立` };
  }
  if (client.alive === false) {
    return { ok: false, error: `机器人 ${target.botId} 连接已失效(等待守护进程自动重建)` };
  }
  let res;
  try {
    res = await client.sendMessage(target.chatid, { msgtype: 'markdown', markdown: { content } });
  } catch (err) {
    return { ok: false, error: `aibot 推送异常: ${err.message}` };
  }
  if (res?.errcode === 0) return { ok: true };
  return { ok: false, error: `aibot 推送失败(errcode=${res?.errcode}): ${res?.errmsg || '未知错误'}` };
}
