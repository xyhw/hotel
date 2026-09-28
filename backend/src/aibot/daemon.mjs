// src/aibot/daemon.mjs
// 智能机器人守护进程:常驻连接池 + 群消息命令路由 + 告警出站接线。
// 生命周期:start() 读全部绑定建连接 → 池事件 → handleAibotCommand → WSClient 回复。
// 部署形态:PM2 第四应用(hotelradar-aibot),与 backend 同库不同进程。

import mongoose from 'mongoose';
import { handleAibotCommand, HANDLER_NO_REPLY } from './commandRouter.mjs';
import { isBindingCodeValid, hashBindingCode } from './bindingCode.mjs';

// 数据库依赖实现(注入 commandRouter 的 deps 契约)。
// 动态 import 惰性解析:daemon 可独立于 backend 主进程启动(单独进程注册模型)。
async function loadModels() {
  const Alert = mongoose.models.Alert || (await import('../models/Alert.mjs')).default;
  const ScrapeRecord = mongoose.models.ScrapeRecord || (await import('../models/ScrapeRecord.mjs')).default;
  const AibotBinding = mongoose.models.AibotBinding || (await import('../models/AibotBinding.mjs')).default;
  return { Alert, ScrapeRecord, AibotBinding };
}

async function buildDbDeps() {
  const { Alert, ScrapeRecord, AibotBinding } = await loadModels();
  return buildDbDepsFromModels({ Alert, ScrapeRecord, AibotBinding });
}

// 由模型三元组构建 commandRouter 依赖契约(生产与测试共用同一实现,测试注入已连接模型)
function buildDbDepsFromModels({ Alert, ScrapeRecord, AibotBinding }) {
  return {
    // 按口令找 pending 绑定:口令哈希是查询键
    findPendingByCode: async (code) => {
      const hash = hashBindingCode(code);
      return AibotBinding.findOne({ status: 'pending', bindingCodeHash: hash })
        .select('+bindingCodeHash +bindingCodeExpireAt');
    },
    findActiveByChatid: async (chatid) => AibotBinding.findOne({ chatid, status: 'active' }),
    activateBinding: async (binding, chatid) => {
      await AibotBinding.updateOne(
        { _id: binding._id },
        { $set: { chatid, status: 'active', activatedAt: new Date(), bindingCodeHash: '', bindingCodeExpireAt: null } },
      );
    },
    deactivateBinding: async (binding) => {
      await AibotBinding.updateOne(
        { _id: binding._id },
        { $set: { chatid: '', status: 'pending', bindingCodeHash: '', bindingCodeExpireAt: null } },
      );
    },
    // 今日价格:主形态最新一条
    getTodayPrice: async (hotelId) => {
      const { isMainFormRecord } = await import('../services/compareService.mjs');
      const rec = await ScrapeRecord.findOne({ hotelId }).sort({ scrapedAt: -1 }).lean();
      if (!rec || !isMainFormRecord(rec)) return null;
      return {
        hotelName: rec.hotelName || hotelId,
        minPrice: rec.minPrice,
        rooms: (rec.rooms || []).map((r) => ({ name: r.name, minPrice: r.minPrice })),
      };
    },
    // 竞对比价:最新记录的 nearby 列表
    getCompetitorCompare: async (hotelId) => {
      const { isMainFormRecord } = await import('../services/compareService.mjs');
      const rec = await ScrapeRecord.findOne({ hotelId }).sort({ scrapedAt: -1 }).lean();
      if (!rec || !isMainFormRecord(rec)) return null;
      const nearby = (rec.nearby || []).filter((n) => n.minPrice > 0).slice(0, 6);
      return { rows: nearby.map((n) => ({ name: n.name, minPrice: n.minPrice, mine: rec.minPrice })) };
    },
    getRecentAlerts: async (hotelId, limit) => Alert.find({ hotelId })
      .sort({ sentAt: -1 }).limit(limit).lean(),
    isBindingCodeValid,
  };
}

export function createDaemon({ pool, models } = {}) {
  let started = false;
  let unhook = null;

  // deps 惰性解析:daemon 独立进程启动时 mongoose.models.* 尚未注册,
  // 首次用到时动态 import 模型并构建 deps;解析后缓存复用。
  let depsPromise = null;
  function getDeps() {
    if (!depsPromise) {
      depsPromise = models
        ? Promise.resolve(buildDbDepsFromModels(models))
        : buildDbDeps();
    }
    return depsPromise;
  }

  async function syncBindings() {
    const AibotBinding = mongoose.models.AibotBinding || (await import('../models/AibotBinding.mjs')).default;
    const bindings = await AibotBinding.find({ status: 'active' }).select('+botSecret');
    for (const b of bindings) {
      await pool.ensure({ botId: b.botId, secret: b.botSecret });
    }
    // 清理:active 绑定已不存在的连接(绑定被删/失效)
    for (const botId of new Set([...pool.clients.keys()])) {
      if (!bindings.some((b) => b.botId === botId)) {
        await pool.remove(botId);
      }
    }
  }

  // 帧处理:群消息 → 路由 → 回复
  async function onFrame(frameInfo) {
    const client = pool.get(frameInfo.botId);
    if (!client) return;
    const deps = await getDeps();
    const out = await handleAibotCommand(frameInfo, deps);
    if (out === HANDLER_NO_REPLY) return;
    const frame = frameInfo.frame;
    // 单帧完成式回复(finish=true):命令查询是短事务,不开长流
    const streamId = `stream-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      await client.replyStream(frame, streamId, out.content, true);
    } catch (err) {
      console.error('[aibot] 回复失败:', err.message);
    }
    // 活跃度维护(尽力而为)
    try {
      const AibotBinding = mongoose.models.AibotBinding || (await import('../models/AibotBinding.mjs')).default;
      const chatid = frame?.body?.chatid;
      if (chatid) await AibotBinding.updateOne({ chatid, status: 'active' }, { $set: { lastMsgAt: new Date() } });
    } catch { /* 统计失败不影响主流程 */ }
  }

  return {
    async start() {
      if (started) return;
      started = true;
      unhook = pool.onMessage(onFrame);
      await syncBindings();
      console.log('[aibot] 守护进程已启动');
    },
    async stop() {
      started = false;
      unhook?.();
      await pool.stop();
    },
    syncBindings, // 暴露给绑定管理路由:创建/激活/删除绑定时调用
    onFrame, // 测试直接注入帧
  };
}
