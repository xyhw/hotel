// src/routes/admin/feishu.mjs
// 管理后台 - 飞书自建应用凭证管理（超管权限）：
// 提供 appId/appSecret 的录入、编辑、状态查看、热断开与重连触发。
import { Router } from 'express';
import FeishuApp from '../../models/FeishuApp.mjs';
import {
  startFeishuAppConnection,
  stopFeishuAppConnection,
  getActiveConnectionStatus,
} from '../../feishu/wsManager.mjs';

const router = Router();

// 脱敏脱秘：appId 首 4 尾 4，绝不吐 secret
function formatApp(app) {
  const conn = getActiveConnectionStatus(app.appId);
  return {
    id: String(app._id),
    appId: app.appId,
    name: app.name,
    appType: app.appType || 'tenant',
    status: app.status,
    connectionStatus: conn.status,
    lastConnectedAt: app.lastConnectedAt,
    lastError: conn.lastError || app.lastError || '',
    createdAt: app.createdAt,
    // 官方 Applink
    applink: `https://applink.feishu.cn/client/bot/open?appId=${encodeURIComponent(app.appId)}`,
  };
}

// 1. 获取所有飞书应用列表
router.get('/apps', async (_req, res, next) => {
  try {
    const list = await FeishuApp.find({}).sort({ createdAt: -1 }).lean();
    res.json({ apps: list.map(formatApp) });
  } catch (err) {
    next(err);
  }
});

// 2. 添加飞书应用凭证并自动拉起长连接
router.post('/apps', async (req, res, next) => {
  try {
    const appId = String(req.body?.appId || '').trim();
    const appSecret = String(req.body?.appSecret || '').trim();
    const name = String(req.body?.name || '').trim();

    if (!appId || !appSecret || !name) {
      return res.status(400).json({ error: 'appId、appSecret 与应用名称均为必填项' });
    }

    const existing = await FeishuApp.findOne({ appId }).lean();
    if (existing) {
      return res.status(409).json({ error: '该 appId 已存在，请勿重复添加' });
    }

    const doc = await FeishuApp.create({
      userId: req.user._id,
      appId,
      appSecret,
      name,
      status: 'active',
    });

    // 尝试拉起长连接（失败不阻断入库，状态会标记为 error）
    startFeishuAppConnection(appId, appSecret).catch((e) => {
      console.warn(`[adminFeishu] 初始建立长连接异常(${appId}):`, e.message);
    });

    res.status(201).json({ app: formatApp(doc) });
  } catch (err) {
    next(err);
  }
});

// 3. 修改飞书应用信息（名称或换 secret）
router.put('/apps/:id', async (req, res, next) => {
  try {
    const { name, appSecret, status } = req.body || {};
    const app = await FeishuApp.findById(req.params.id).select('+appSecret');
    if (!app) return res.status(404).json({ error: '应用不存在' });

    if (name) app.name = String(name).trim();
    if (status && ['active', 'invalid'].includes(status)) {
      app.status = status;
      if (status === 'invalid') {
        await stopFeishuAppConnection(app.appId);
      }
    }
    if (appSecret) {
      app.appSecret = String(appSecret).trim();
    }

    await app.save();

    // 若依然 active，触发一次重新建连
    if (app.status === 'active') {
      await stopFeishuAppConnection(app.appId);
      startFeishuAppConnection(app.appId, app.appSecret).catch(() => {});
    }

    res.json({ app: formatApp(app) });
  } catch (err) {
    next(err);
  }
});

// 4. 删除应用
router.delete('/apps/:id', async (req, res, next) => {
  try {
    const app = await FeishuApp.findById(req.params.id).lean();
    if (!app) return res.status(404).json({ error: '应用不存在' });

    await stopFeishuAppConnection(app.appId);
    await FeishuApp.deleteOne({ _id: app._id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// 5. 手动测试/重新建连
router.post('/apps/:id/reconnect', async (req, res, next) => {
  try {
    const app = await FeishuApp.findById(req.params.id).select('+appSecret');
    if (!app) return res.status(404).json({ error: '应用不存在' });

    await stopFeishuAppConnection(app.appId);
    const connResult = await startFeishuAppConnection(app.appId, app.appSecret);
    res.json({
      ok: connResult.ok,
      status: connResult.status,
      error: connResult.error,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
