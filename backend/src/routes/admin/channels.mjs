// src/routes/admin/channels.mjs - B2.4 通知通道后台配置（预留通道）
// GET /api/admin/channels：通道注册表 + 后台配置合并视图
// PUT /api/admin/channels/:code：配置单通道 enabled/config（公众号/飞书接入前可先存参数）
// 现阶段仅企微实装；预留通道接入后发送前经 notifyChannels.canUseChannel 检查生效。
import { Router } from 'express';
import { requirePermission } from '../../middleware/auth.mjs';
import { opLog } from '../../middleware/logger.mjs';
import {
  NOTIFY_CHANNELS,
  getChannelDef,
  getNotifyChannelsConfig,
  saveNotifyChannelConfig,
} from '../../services/notifyChannels.mjs';

export function createAdminChannelsRouter() {
  const router = Router();

  // GET /channels - 通道注册表 + 配置合并视图
  router.get('/channels', async (req, res, next) => {
    try {
      const cfg = await getNotifyChannelsConfig();
      res.json({
        channels: NOTIFY_CHANNELS.map((ch) => ({
          code: ch.code,
          label: ch.label,
          implemented: ch.implemented,
          basic: ch.basic,
          enabled: cfg[ch.code]?.enabled === true,
          config: cfg[ch.code]?.config || {},
        })),
      });
    } catch (err) { next(err); }
  });

  // PUT /channels/:code - 配置单通道（enabled + 任意 config 占位）
  router.put(
    '/channels/:code',
    requirePermission('admin.settings.manage'),
    opLog('admin.channels.update', (req) => ({ code: req.params.code, enabled: req.body?.enabled })),
    async (req, res, next) => {
      try {
        const def = getChannelDef(req.params.code);
        if (!def) return res.status(404).json({ error: '未知通道' });
        const { enabled, config } = req.body || {};
        if (enabled !== undefined && typeof enabled !== 'boolean') {
          return res.status(400).json({ error: 'enabled 必须为布尔值' });
        }
        if (config !== undefined && (config === null || typeof config !== 'object' || Array.isArray(config))) {
          return res.status(400).json({ error: 'config 必须为对象' });
        }
        const r = await saveNotifyChannelConfig(def.code, { enabled, config });
        res.json({ ok: true, channel: r.channel });
      } catch (err) { next(err); }
    }
  );

  return router;
}
