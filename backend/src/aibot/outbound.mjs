// src/aibot/outbound.mjs
// aibot 出站：backend 进程不持有长连接（企微长连接单例，自建会互踢），
// 一律经 daemon 推送桥（127.0.0.1 HTTP）委托持有连接的守护进程发送；
// 桥不可达/发送失败时返回 ok:false，由调用方回落 webhook，不抛异常。

const BRIDGE_TIMEOUT_MS = 5000;

// 每次调用读 env：测试可动态注入随机端口
function bridgePort() {
  return process.env.AIBOT_BRIDGE_PORT || '3011';
}

// 桥统一发送：botId = 机器人原始凭证（WS 连接键）；target = chatid(群) 或 userid(单聊)。
// opts: { kind?: 'image', imageBase64?: string } —— kind='image' 时 content 可空，改走 uploadMedia + sendMediaMessage。
export async function sendViaBridge(botId, target, content, opts = {}) {
  const { kind, imageBase64, filename, timeoutMs } = opts || {};
  if (!botId || !target) {
    return { ok: false, error: '推送目标不完整（缺 botId/target）' };
  }
  if (kind === 'image' ? !imageBase64 : !content) {
    return {
      ok: false,
      error: kind === 'image' ? '图片推送需 imageBase64' : '推送目标不完整（缺 content）',
    };
  }
  const ctrl = new AbortController();
  const budget = Number(timeoutMs) > 0 ? Number(timeoutMs) : BRIDGE_TIMEOUT_MS;
  const timer = setTimeout(() => ctrl.abort(), budget);
  try {
    const res = await fetch(`http://127.0.0.1:${bridgePort()}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: process.env.AIBOT_BRIDGE_TOKEN || '',
        botId,
        target,
        content,
        kind,
        imageBase64,
        filename,
      }),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data.ok === 'boolean') return data;
    return { ok: false, error: `bridge 响应异常(HTTP ${res.status})` };
  } catch (err) {
    return { ok: false, error: `bridge 不可达: ${err.message}` };
  } finally {
    clearTimeout(timer);
  }
}

// markdown 主动推送 payload（aibot_send_msg: chat_type 2=群聊）——保留导出，兼容既有调用方
export function buildAlertCardPayload(binding, alert) {
  return {
    chatid: binding.chatid,
    chat_type: 2,
    msgtype: 'markdown',
    markdown: { content: alert.content },
  };
}

// 告警卡片兜底腿（alertService 调用；第一参兼容 binding 与 pushCtx 两种形态）
export async function sendAibotAlertCard(binding, alert) {
  if (binding?.status !== 'active' || !binding?.chatid) {
    return { ok: false, error: '绑定未激活(群未绑定或状态非 active)' };
  }
  return sendViaBridge(binding.botId, binding.chatid, alert?.content);
}

// 通用 markdown 主动推送（采集播报/AI 日报用；按 botId + chatid 定位，不依赖告警绑定结构）
export async function sendAibotMarkdown(target, { content } = {}) {
  if (!target?.botId || !target?.chatid) {
    return { ok: false, error: '推送目标不完整（缺 botId 或 chatid）' };
  }
  return sendViaBridge(target.botId, target.chatid, content);
}

// 单聊主动推送：target = { botId, userid }。sendMessage 单聊填用户 userid。
export async function sendAibotUserMsg(target, { content } = {}) {
  if (!target?.botId || !target?.userid) {
    return { ok: false, error: '单聊推送目标不完整（缺 botId 或 userid）' };
  }
  return sendViaBridge(target.botId, target.userid, content);
}

// 单聊图片推送：target = { botId, userid }；经桥 uploadMedia + sendMediaMessage 发图。
// caption 可选：图发出后再补一条 markdown 说明（图已达、文字失败不致命，只附 captionError）。
// 说明：企微分片上传走 WS 多轮往返（init→chunk→finish）且 filename 必填，比文本慢得多，故单独给更长超时。
export const IMAGE_PUSH_TIMEOUT_MS = 30_000;
export async function sendAibotUserImageMsg(target, { imageBase64, caption, filename = 'qrcode.png' } = {}) {
  if (!target?.botId || !target?.userid) {
    return { ok: false, error: '单聊推送目标不完整（缺 botId 或 userid）' };
  }
  if (!imageBase64) return { ok: false, error: '缺 imageBase64' };
  const r = await sendViaBridge(target.botId, target.userid, '', {
    kind: 'image',
    imageBase64,
    filename,
    timeoutMs: IMAGE_PUSH_TIMEOUT_MS,
  });
  if (!r.ok) return r;
  if (caption) {
    const c = await sendViaBridge(target.botId, target.userid, caption);
    if (!c.ok) return { ok: true, captionError: c.error };
  }
  return r;
}
