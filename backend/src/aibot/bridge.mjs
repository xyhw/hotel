// src/aibot/bridge.mjs
// daemon 进程内的推送桥：backend 进程不持有长连接（企微长连接单例，自建会互踢），
// 通过 127.0.0.1 HTTP 把「群/单聊主动推送」委托给持有连接的 daemon 进程。
// 安全：仅绑定回环地址；配置 AIBOT_BRIDGE_TOKEN 后强制校验（生产推荐）。
import http from 'node:http';
import { isWecomAibotPaused } from './channelGate.mjs';

export const BRIDGE_DEFAULT_PORT = 3011;

// token 未配置只提醒一次，避免每次推送刷日志
let bridgeTokenWarned = false;

function json(res, statusCode, obj) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

// 起 HTTP 桥；返回 Promise<http.Server>（listen 成功后 resolve）。port=0 → 随机端口（测试）。
export function startBridge({
  pool,
  port = Number(process.env.AIBOT_BRIDGE_PORT || BRIDGE_DEFAULT_PORT),
  host = '127.0.0.1',
  token = process.env.AIBOT_BRIDGE_TOKEN || '',
} = {}) {
  if (!pool || typeof pool.get !== 'function') {
    throw new Error('bridge 需要 connection pool（需 get 方法）');
  }

  const server = http.createServer(async (req, res) => {
    const path = (req.url || '').split('?')[0];
    if (req.method !== 'POST' || path !== '/push') {
      return json(res, 404, { ok: false, error: 'not found' });
    }

    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      return json(res, 400, { ok: false, error: '请求体不是合法 JSON' });
    }

    if (token) {
      if (body.token !== token) return json(res, 401, { ok: false, error: 'unauthorized' });
    } else if (!bridgeTokenWarned) {
      // 未配 token：服务只监听 127.0.0.1，天然仅本机可达；打一行提醒即可。
      console.warn('[aibot:bridge] AIBOT_BRIDGE_TOKEN 未配置，仅靠回环绑定保护（建议生产配置）');
      bridgeTokenWarned = true;
    }

    const { botId, target, content, kind, imageBase64, filename } = body || {};
    // 企微通道出站总闸（2026-11-08 用户发现暂停后仍在发）：通道暂停时拒绝一切出站
    // （告警卡片/播报/日报全走此桥）；调用方按 ok:false 回落 webhook（webhook 同关 → 静默）。
    if (await isWecomAibotPaused()) {
      return json(res, 200, { ok: false, code: 'channel_disabled', error: '企微通道已暂停' });
    }
    if (!botId || !target) {
      return json(res, 200, { ok: false, error: 'botId/target 必填' });
    }
    const isImage = kind === 'image';
    if (isImage && !imageBase64) {
      return json(res, 200, { ok: false, error: 'kind=image 时需 imageBase64' });
    }
    if (isImage && kind !== 'image') {
      return json(res, 200, { ok: false, error: `未知推送 kind: ${kind}` });
    }
    if (!isImage && !content) {
      return json(res, 200, { ok: false, error: 'content 必填（文本推送）' });
    }

    const client = pool.get(botId);
    if (!client || client.alive === false) {
      return json(res, 200, { ok: false, error: `机器人 ${botId} 连接未建立或已失效` });
    }

    try {
      if (isImage) {
        let buf;
        try {
          buf = Buffer.from(imageBase64, 'base64');
        } catch {
          return json(res, 200, { ok: false, error: '图片 base64 解码失败' });
        }
        if (!buf.length || buf.length > 2 * 1024 * 1024) {
          return json(res, 200, { ok: false, error: '图片数据为空或超过 2MB 上限' });
        }
        // 企微要求 filename 必填（缺失会 errcode 40058），给默认占位名
        const up = await client.uploadMedia(buf, { type: 'image', filename: filename || 'qrcode.png' });
        if (!up?.media_id) {
          return json(res, 200, {
            ok: false,
            error: `上传临时素材失败(errcode=${up?.errcode ?? '?'}): ${up?.errmsg || '未返回 media_id'}`,
          });
        }
        const r = await client.sendMediaMessage(target, 'image', up.media_id);
        if (r?.errcode === 0) return json(res, 200, { ok: true });
        return json(res, 200, {
          ok: false,
          error: `aibot 图片推送失败(errcode=${r?.errcode}): ${r?.errmsg || '未知错误'}`,
        });
      }
      const r = await client.sendMessage(target, { msgtype: 'markdown', markdown: { content } });
      if (r?.errcode === 0) return json(res, 200, { ok: true });
      return json(res, 200, {
        ok: false,
        error: `aibot 推送失败(errcode=${r?.errcode}): ${r?.errmsg || '未知错误'}`,
      });
    } catch (err) {
      return json(res, 200, { ok: false, error: `aibot 推送异常: ${err.message}` });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      console.log(`[aibot:bridge] 推送桥已监听 http://${host}:${port}/push`);
      resolve(server);
    });
  });
}

export default { startBridge, BRIDGE_DEFAULT_PORT };
