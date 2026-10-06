// src/aibot/daemon.mjs
// 智能机器人守护进程:常驻连接池 + 群消息命令路由 + 告警出站接线。
// 生命周期:start() 按 AibotBot(集团级凭证)建连接 → 池事件 → handleAibotCommand → WSClient 回复。
// 连接归属:同一机器人只允许一条长连接,连接只在本进程建立;backend 写库后由周期同步感知。
// 部署形态:PM2 第四应用(hotelradar-aibot),与 backend 同库不同进程。

import mongoose from 'mongoose';
import { handleAibotCommand, HANDLER_NO_REPLY, helpText } from './commandRouter.mjs';
import { isBindingCodeValid, hashBindingCode } from './bindingCode.mjs';
import { shanghaiDayStart } from '../services/scrapeReportService.mjs';
import { startBridge } from './bridge.mjs';

// 取数形态说明:同一 hotelId 的 ScrapeRecord 有两种落库形态 —
//   主采形态(nearby/futurePrices/raw 存在)与竞对补采形态(仅 rooms 价格)。
// 旧实现取最新一条后用 isMainFormRecord 一刀切,补采形态在最新位时价格/库存
// 指令误答「暂无数据」(后台明明有价格)。正确姿势:每类指令按自己需要的
// 字段取「最新一条有该字段的记录」,同时严格限定 userId(数据隔离)。
// 字段判据与 isMainFormRecord 一致:空数组不算有(首采部分失败会留空)。
function recordHasRooms(rec) {
  return Array.isArray(rec?.rooms) && rec.rooms.length > 0;
}
function recordHasFuture(rec) {
  return Array.isArray(rec?.futurePrices) && rec.futurePrices.length > 0;
}
function recordHasNearby(rec) {
  return Array.isArray(rec?.nearby) && rec.nearby.length > 0;
}

// 机器人连接同步周期:创建/删除机器人后最迟一个周期生效(口令 15 分钟 TTL,延迟无感)
export const BOT_SYNC_INTERVAL_MS = 15 * 1000;
// ---- AI 建议数据穿透(v3) ----
// 现场拉历史算四组对比,全部金额口径,缺数据的维度直接不返回:
//   vsYesterday  昨日末采 vs 今日最新(主形态)
//   vsLastWeek   7 天前同日末采 vs 今日最新
//   weekRange    近 7 天每日末采的 min~max
//   weekPosition 今天处在 7 天区间的位置(贵/便宜/中间,白话由文案层拼)
//   competitorMoves 同名对手:本条 nearby vs 昨日末采 nearby 的金额差
// 查询量:最多 5 次 findOne,对单店查询量级可忽略。
async function buildAdviceInsights(userId, hotelId, todayRec) {
  const ScrapeRecordModel = mongoose.models.ScrapeRecord || (await import('../models/ScrapeRecord.mjs')).default;
  const out = {};

  // 上海时区日界(与播报/日报口径一致)
  const dayStart = shanghaiDayStart();
  const yesterdayStart = new Date(dayStart.getTime() - 24 * 3600 * 1000);
  const lastWeekStart = new Date(dayStart.getTime() - 7 * 24 * 3600 * 1000);

  // 昨日末采 / 上周同日末采(主形态:带 rooms)
  const [yRec, wRec] = await Promise.all([
    ScrapeRecordModel.findOne({ userId, hotelId, scrapedAt: { $lt: dayStart }, rooms: { $ne: [] } })
      .sort({ scrapedAt: -1 }).lean(),
    ScrapeRecordModel.findOne({
      userId, hotelId,
      scrapedAt: { $gte: lastWeekStart, $lt: new Date(lastWeekStart.getTime() + 24 * 3600 * 1000) },
      rooms: { $ne: [] },
    }).sort({ scrapedAt: -1 }).lean(),
  ]);
  const todayMin = todayRec?.minPrice ?? null;
  if (todayMin != null && yRec?.minPrice != null) out.vsYesterday = Math.round(todayMin) - Math.round(yRec.minPrice);
  if (todayMin != null && wRec?.minPrice != null) out.vsLastWeek = Math.round(todayMin) - Math.round(wRec.minPrice);

  // 近 7 天区间:每日末采的 minPrice(有数的日才计入;不足 3 天不算区间)
  const weekRecs = await ScrapeRecordModel.find({ userId, hotelId, scrapedAt: { $gte: new Date(dayStart.getTime() - 6 * 24 * 3600 * 1000) }, minPrice: { $gt: 0 } })
    .select({ minPrice: 1, scrapedAt: 1 }).sort({ scrapedAt: 1 }).lean();
  const byDay = new Map();
  for (const r of weekRecs) {
    const key = new Date(r.scrapedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
    byDay.set(key, Math.round(r.minPrice)); // 升序遍历,同日后者覆盖 = 当日末采
  }
  const dayVals = [...byDay.values()];
  if (dayVals.length >= 3 && todayMin != null) {
    const min = Math.min(...dayVals);
    const max = Math.max(...dayVals);
    const mid = (min + max) / 2;
    out.weekRange = [min, max];
    out.weekPosition = todayMin > mid ? '偏贵' : todayMin < mid ? '偏便宜' : '居中';
  }

  // 对手动静:本条 nearby vs 昨日及以前最近一次非空 nearby 快照(按 name 配对,仅价差非零者)。
  // 注意:主形态记录可能 nearby 为空(补采形态才带 nearby),须单独按 nearby 非空查询,
  // 不能复用 yRec(它按 rooms 非空取,主形态,nearby 常为 [])。
  const curNearby = Array.isArray(todayRec?.nearby) ? todayRec.nearby : [];
  let prevNearby = [];
  if (curNearby.length) {
    const prevNearbyRec = await ScrapeRecordModel.findOne({ userId, hotelId, scrapedAt: { $lt: dayStart }, nearby: { $exists: true, $ne: [] } })
      .sort({ scrapedAt: -1 }).lean();
    prevNearby = Array.isArray(prevNearbyRec?.nearby) ? prevNearbyRec.nearby : [];
  }
  if (curNearby.length && prevNearby.length) {
    const prevMap = new Map(prevNearby.filter((n) => n.name && n.minPrice > 0).map((n) => [n.name, n.minPrice]));
    const moves = [];
    for (const n of curNearby) {
      if (!n.name || !(n.minPrice > 0)) continue;
      const prevPrice = prevMap.get(n.name);
      if (prevPrice == null) continue;
      const diff = Math.round(n.minPrice - prevPrice);
      if (diff !== 0) moves.push({ name: n.name, diff });
    }
    if (moves.length) out.competitorMoves = moves;
  }
  return out;
}


// 数据库依赖实现(注入 commandRouter 的 deps 契约)。
// 动态 import 惰性解析:daemon 可独立于 backend 主进程启动(单独进程注册模型)。
async function loadModels() {
  const Alert = mongoose.models.Alert || (await import('../models/Alert.mjs')).default;
  const ScrapeRecord = mongoose.models.ScrapeRecord || (await import('../models/ScrapeRecord.mjs')).default;
  const MonitorList = mongoose.models.MonitorList || (await import('../models/MonitorList.mjs')).default;
  const AibotBot = mongoose.models.AibotBot || (await import('../models/AibotBot.mjs')).default;
  const AibotBinding = mongoose.models.AibotBinding || (await import('../models/AibotBinding.mjs')).default;
  const AibotIdentity = mongoose.models.AibotIdentity || (await import('../models/AibotIdentity.mjs')).default;
  const User = mongoose.models.User || (await import('../models/User.mjs')).default;
  return { Alert, ScrapeRecord, MonitorList, AibotBot, AibotBinding, AibotIdentity, User };
}

async function buildDbDeps() {
  const models = await loadModels();
  return buildDbDepsFromModels(models);
}

// 由模型集合构建 commandRouter 依赖契约(生产与测试共用同一实现,测试注入已连接模型)
// 数据作用域铁律:所有查询必须带 userId —— 群内查询的数据归属 = 绑定归属账号。
// 生产上同一 hotelId 常被多账号同时监控(各账号独立采集),不带 userId 会随机
// 拿到别人的采集/告警/建议(数据串号)。
export function buildDbDepsFromModels({ Alert, ScrapeRecord, MonitorList, AibotBot, AibotBinding, AibotIdentity, User }) {
  return {
    // 按口令找 pending 绑定:口令哈希是查询键
    findPendingByCode: async (code) => {
      const hash = hashBindingCode(code);
      return AibotBinding.findOne({ status: 'pending', bindingCodeHash: hash })
        .select('+bindingCodeHash +bindingCodeExpireAt');
    },
    // 一群多店:取本群全部 active 绑定(群内按 chatSelectedAt 定「当前门店」)
    listActiveByChatid: async (chatid) => AibotBinding.find({ chatid, status: 'active' }),
    // 兼容保留:单店语义的取一条(旧调用方与测试仍可能用)
    findActiveByChatid: async (chatid) => AibotBinding.findOne({ chatid, status: 'active' }),
    activateBinding: async (binding, chatid) => {
      await AibotBinding.updateOne(
        { _id: binding._id },
        {
          $set: {
            chatid,
            status: 'active',
            activatedAt: new Date(),
            // 新绑定的门店自动成为本群「当前门店」
            chatSelectedAt: new Date(),
            bindingCodeHash: '',
            bindingCodeExpireAt: null,
          },
        },
      );
    },
    // 切换本群当前门店:只动 chatSelectedAt,不动 status/chatid
    switchChatHotel: async (chatid, binding) => {
      await AibotBinding.updateOne(
        { _id: binding._id, chatid, status: 'active' },
        { $set: { chatSelectedAt: new Date() } },
      );
    },
    deactivateBinding: async (binding) => {
      await AibotBinding.updateOne(
        { _id: binding._id },
        {
          $set: {
            chatid: '',
            status: 'pending',
            // 解绑后清掉选择时间:否则重绑时会残留旧时间,干扰「当前门店」判定
            chatSelectedAt: null,
            bindingCodeHash: '',
            bindingCodeExpireAt: null,
          },
        },
      );
    },
    // 口令归属校验支撑:口令对应绑定的 botRef → 那台机器人的 botId。
    // (共享机器人服务多账号,路由按「绑定的机器人」而非「机器人 owner」校验)
    getBindingBotId: async (binding) => {
      if (!binding?.botRef) return null;
      const bot = await AibotBot.findById(binding.botRef).select('botId').lean();
      return bot?.botId || null;
    },
    // 今日价格/房态:取最新一条带 rooms 的记录。
    // 不用 isMainFormRecord 一刀切 —— 竞对补采形态同样带完整 rooms 价格,
    // 后台能看到价格,机器人就必须能答(修复「说今天没有价格」)。
    // 注:rooms 必须带上 stock/status —— 「库存」指令依赖这两个字段。
    getTodayPrice: async (userId, hotelId) => {
      const rec = await ScrapeRecord.findOne({ userId, hotelId, rooms: { $exists: true, $ne: [] } })
        .sort({ scrapedAt: -1 }).lean();
      if (!rec || !recordHasRooms(rec)) return null;
      // 昨日参照:今日 0 点前最近一条,供价格点评对比(缺数据则不点评涨跌)
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const prev = await ScrapeRecord.findOne({ userId, hotelId, scrapedAt: { $lt: dayStart } })
        .sort({ scrapedAt: -1 }).lean();
      return {
        hotelName: rec.hotelName || hotelId,
        minPrice: rec.minPrice,
        avgPrice: rec.avgPrice ?? null,
        soldOutRate: rec.soldOutRate ?? null,
        prevMinPrice: prev?.minPrice ?? null,
        rooms: (rec.rooms || []).map((r) => ({ name: r.name, minPrice: r.minPrice, stock: r.stock, status: r.status })),
      };
    },
    // 今日概览:价格/房型 + 今日告警一次聚合(群内一屏看完)
    getOverview: async (userId, hotelId) => {
      const rec = await ScrapeRecord.findOne({ userId, hotelId, rooms: { $exists: true, $ne: [] } })
        .sort({ scrapedAt: -1 }).lean();
      if (!rec || !recordHasRooms(rec)) return null;
      const rooms = rec.rooms || [];
      // 今日告警:以自然日为界(与 P0 同日去重的口径一致);只算本人账号的
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const alerts = await Alert.find({ userId, hotelId, sentAt: { $gte: dayStart } })
        .sort({ sentAt: -1 }).limit(20).lean();
      // 严重度排序:库里的字母序不等于业务优先级,必须在内存里按权重挑
      const rank = { high: 3, medium: 2, low: 1 };
      const top = alerts.slice().sort((a, b) => (rank[b.severity] || 0) - (rank[a.severity] || 0))[0] || null;
      // 价格动势参照:今日最新 vs 昨日末采(供概览点评)
      const prevRec = await ScrapeRecord.findOne({ userId, hotelId, scrapedAt: { $lt: dayStart } })
        .sort({ scrapedAt: -1 }).lean();
      return {
        hotelName: rec.hotelName || hotelId,
        minPrice: rec.minPrice,
        avgPrice: rec.avgPrice ?? null,
        soldOutRate: rec.soldOutRate ?? null,
        prevMinPrice: prevRec?.minPrice ?? null,
        roomCount: rooms.length,
        tightCount: rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length,
        soldOutCount: rooms.filter((r) => r.status === '售罄').length,
        alertCount: alerts.length,
        topAlert: top ? { title: top.title, severity: top.severity } : null,
      };
    },
    // 未来走势:最新一条带 futurePrices 的记录(补采形态天然没有,自然跳过)
    getFuturePrices: async (userId, hotelId, days = 7) => {
      const rec = await ScrapeRecord.findOne({ userId, hotelId, futurePrices: { $exists: true, $ne: [] } })
        .sort({ scrapedAt: -1 }).lean();
      if (!rec || !recordHasFuture(rec)) return null;
      const list = (rec.futurePrices || []).filter((d) => d && d.date).slice(0, days);
      return {
        hotelName: rec.hotelName || hotelId,
        days: list.map((d) => ({ date: d.date, minPrice: d.minPrice, soldOutRate: d.soldOutRate ?? null })),
      };
    },
    // AI 建议:取最近一条「已生成建议」的记录。
    // 不直接用最新记录 —— 最新一条可能尚未生成建议,那样会误报「暂无建议」。
    getAdvice: async (userId, hotelId) => {
      const rec = await ScrapeRecord.findOne({ userId, hotelId, 'pointAdvice.summary': { $nin: ['', null] } })
        .sort({ scrapedAt: -1 }).lean();
      if (!rec) return null;
      const pa = rec.pointAdvice || {};
      // v3 数据穿透:机器人现场拉历史算对比(环比/上周比/7天区间/对手动静),全部金额口径。
      // 缺数据的维度直接不返回,文案层按缺省处理 —— 不编数。
      const insights = await buildAdviceInsights(userId, hotelId, rec);
      return {
        hotelName: rec.hotelName || hotelId,
        summary: pa.summary || '',
        trend: pa.trend || '',
        inventory: pa.inventory || '',
        action: pa.action || '',
        generatedAt: pa.generatedAt || null,
        basis: pa.basis || null,
        reasonSignals: Array.isArray(pa.actionData?.reasonSignals) ? pa.actionData.reasonSignals : [],
        insights,
      };
    },
    // 竞对比价:最新一条带 nearby 的记录(补采形态天然没有,自然跳过)
    getCompetitorCompare: async (userId, hotelId) => {
      const rec = await ScrapeRecord.findOne({ userId, hotelId, nearby: { $exists: true, $ne: [] } })
        .sort({ scrapedAt: -1 }).lean();
      if (!rec || !recordHasNearby(rec)) return null;
      // 对手上一次价格:昨日末采的同名 nearby,配对上才带(文案层标 ↑↓)
      const dayStart = shanghaiDayStart();
      const prevRec = await ScrapeRecord.findOne({ userId, hotelId, scrapedAt: { $lt: dayStart }, nearby: { $ne: [] } })
        .sort({ scrapedAt: -1 }).lean();
      const prevMap = new Map(
        ((prevRec?.nearby) || []).filter((n) => n.name && n.minPrice > 0).map((n) => [n.name, n.minPrice]),
      );
      const nearby = (rec.nearby || []).filter((n) => n.minPrice > 0).slice(0, 6);
      return {
        rows: nearby.map((n) => ({
          name: n.name,
          minPrice: n.minPrice,
          mine: rec.minPrice,
          distance: n.distance ?? null,
          prevMinPrice: prevMap.get(n.name) ?? null,
        })),
      };
    },
    getRecentAlerts: async (userId, hotelId, limit) => Alert.find({ userId, hotelId })
      .sort({ sentAt: -1 }).limit(limit).lean(),
    // 设置采集播报频率(全部门店生效)。用户级设置，不绑定具体群/店。
    setUserNotifyMode: async (userId, mode) => {
      const { default: User } = await import('../models/User.mjs');
      await User.findByIdAndUpdate(userId, { $set: { scrapeNotifyMode: mode } });
      return true;
    },
    // 「我的酒店」指令:该账号监控中的全部酒店 + 最新价
    listUserHotels: async (userId) => {
      const { isMainFormRecord } = await import('../services/compareService.mjs');
      const hotels = await MonitorList.find({ userId, isActive: true }).sort({ addedAt: 1 }).lean();
      const rows = [];
      for (const h of hotels) {
        const rec = await ScrapeRecord.findOne({ hotelId: h.hotelId }).sort({ scrapedAt: -1 }).lean();
        rows.push({
          hotelId: h.hotelId,
          hotelName: h.name || h.hotelId,
          minPrice: rec && isMainFormRecord(rec) ? rec.minPrice : null,
        });
      }
      return rows;
    },
    // ---- 单聊身份（人视角）----
    getAlertPushMode: async (userId) => {
      const user = await User.findById(userId).select('alertPushMode').lean();
      return user?.alertPushMode === 'both' || user?.alertPushMode === 'group' ? 'both' : 'private';
    },
    setAlertPushMode: async (userId, mode) => {
      await User.updateOne({ _id: userId }, { $set: { alertPushMode: mode } });
    },
    // 群消息记录(二期任务闭环管道):userId 可空,仅落 chatid + 发言者 + intent
    logGroupMsg: async (chatid, fromUserid, intent) => {
      const { default: OperationLog } = await import('../models/OperationLog.mjs');
      await OperationLog.create({
        userId: null,
        action: 'aibot.group_msg',
        target: chatid || '',
        result: 'success',
        detail: { fromUserid, intent },
      });
    },
    // 按机器人 + 企微成员 userid 查身份映射。
    // 数据隔离:单聊所有查询最终都用 identity.userId 限定。
    findIdentity: async (botId, wecomUserid) => {
      // botId 是企微侧 id,需先解析成 AibotBot._id 再比 botRef
      const bot = botId ? await AibotBot.findOne({ botId }).select('_id').lean() : null;
      if (!bot) return null;
      return AibotIdentity.findOne({ botRef: bot._id, wecomUserid }).lean();
    },
    // 配对成功:写入 wecomUserid 并置 active(口令单次消费,清空哈希)
    activateIdentity: async (identityId, wecomUserid) => {
      await AibotIdentity.updateOne(
        { _id: identityId },
        {
          $set: {
            wecomUserid,
            status: 'active',
            boundAt: new Date(),
            identityCodeHash: '',
            identityCodeExpireAt: null,
          },
        },
      );
      return true;
    },
    // 单聊「全部门店概览」:该账号全部监控店 + 最新价 + 今日告警数。
    // 排序:告警数降序,其次保持添加时间升序(稳定排序)。
    listAllHotelsOverview: async (userId) => {
      const hotels = await MonitorList.find({ userId, isActive: true }).sort({ addedAt: 1 }).lean();
      // 「今日」按北京时间(Asia/Shanghai)算,与日报/采集播报口径一致
      const dayStart = shanghaiDayStart();
      const rows = [];
      for (const h of hotels) {
        const rec = await ScrapeRecord.findOne({ userId, hotelId: h.hotelId, rooms: { $exists: true, $ne: [] } })
          .sort({ scrapedAt: -1 }).lean();
        const alertCount = await Alert.countDocuments({ userId, hotelId: h.hotelId, sentAt: { $gte: dayStart } });
        rows.push({
          hotelId: h.hotelId,
          hotelName: h.name || h.hotelId,
          minPrice: rec?.minPrice ?? null,
          soldOutRate: rec?.soldOutRate ?? null,
          alertCount,
          addedAt: h.addedAt,
        });
      }
      // 告警降序;同值时按 addedAt 升序(显式比较,不依赖 sort 稳定性)
      return rows.slice().sort((a, b) => b.alertCount - a.alertCount || a.addedAt - b.addedAt);
    },
    // 身份最近活跃时间回写(尽力而为,失败不影响主流程)
    touchIdentity: async (identityId) => {
      await AibotIdentity.updateOne({ _id: identityId }, { $set: { lastMsgAt: new Date() } }).catch(() => {});
    },
    // 按口令哈希找待配对身份(先解析 botId → botRef)
    findPendingIdentityByCode: async (botId, codeHash) => {
      const bot = botId ? await AibotBot.findOne({ botId }).select('_id').lean() : null;
      if (!bot) return null;
      return AibotIdentity.findOne({
        botRef: bot._id,
        status: 'pending',
        identityCodeHash: codeHash,
      }).select('+identityCodeHash +identityCodeExpireAt').lean();
    },
    isBindingCodeValid,
  };
}

export function createDaemon({ pool, models } = {}) {
  let started = false;
  let unhook = null;
  let syncTimer = null;
  let bridgeServer = null; // 推送桥 HTTP 服务（daemon 内唯一持有长连接，故由它提供）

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

  // 连接同步:按 Bot 表(active)建连;逐条容错,单台失败不断整轮。
  async function syncBots() {
    const { AibotBot } = await loadModels();
    let bots = [];
    try {
      bots = await AibotBot.find({ status: 'active' }).select('+botSecret');
    } catch (err) {
      console.error('[aibot] 同步机器人列表失败:', err.message);
      return { connected: 0, error: err.message };
    }
    for (const bot of bots) {
      try {
        const r = await pool.ensure({ botId: bot.botId, secret: bot.botSecret });
        if (!r.reused) {
          // 新建连接(或 secret 变更重建):记录连接时间并清空旧错误
          await AibotBot.updateOne(
            { _id: bot._id },
            { $set: { lastConnectedAt: new Date(), lastError: '' } },
          );
        }
      } catch (err) {
        await AibotBot.updateOne(
          { _id: bot._id },
          { $set: { lastError: `连接失败: ${err.message}` } },
        ).catch(() => {});
        console.error('[aibot] 机器人连接失败:', bot.botId, err.message);
      }
    }
    // 清理:已失效/被删机器人的连接
    const activeIds = new Set(bots.map((b) => b.botId));
    for (const botId of [...pool.clients.keys()]) {
      if (!activeIds.has(botId)) await pool.remove(botId);
    }
    return { connected: activeIds.size };
  }

  // 帧处理:群消息 → 路由 → 回复
  async function onFrame(frameInfo) {
    const client = pool.get(frameInfo.botId);
    if (!client) return;

    // 连接断开事件:记排障信息,不进命令路由;
    // 主动池移除,让下一轮 syncBots(≤15s)立即重建——SDK 对被踢下线不自动重连。
    if (frameInfo.event === 'disconnected_event') {
      try {
        const { AibotBot } = await loadModels();
        await AibotBot.updateOne(
          { botId: frameInfo.botId },
          { $set: { lastError: '连接断开(被新连接踢掉或凭证失效),等待下轮同步' } },
        );
      } catch { /* 统计失败不影响主流程 */ }
      try { await pool.remove(frameInfo.botId); } catch { /* 池移除失败不影响主流程 */ }
      return;
    }

    // 进群欢迎不依赖命令路由:真实 enter_chat 事件帧无 text 内容,走 handleAibotCommand 会返回 NO_REPLY,
    // 欢迎语永远发不出。这里直接用欢迎语接口推菜单(企微要求进会话必须用 replyWelcome)。
    if (frameInfo.event === 'enter_chat') {
      try {
        if (typeof client.replyWelcome === 'function') {
          await client.replyWelcome(frameInfo.frame, { msgtype: 'text', text: { content: helpText() } });
        }
      } catch (err) {
        console.error('[aibot] 欢迎语发送失败:', err.message);
      }
      return;
    }

    const deps = await getDeps();
    const out = await handleAibotCommand(frameInfo, deps);
    if (out === HANDLER_NO_REPLY) return;
    const frame = frameInfo.frame;
    try {
      // 进入会话只能用欢迎语接口(replyWelcome),普通流式回复会被企微丢弃
      if (frameInfo.event === 'enter_chat' && typeof client.replyWelcome === 'function') {
        await client.replyWelcome(frame, { msgtype: 'text', text: { content: out.content } });
      } else {
        // 单帧完成式回复(finish=true):命令查询是短事务,不开长流
        const streamId = `stream-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await client.replyStream(frame, streamId, out.content, true);
      }
    } catch (err) {
      console.error('[aibot] 回复失败:', err.message);
    }
    // 活跃度维护(尽力而为)
    try {
      const { AibotBinding } = await loadModels();
      const chatid = frame?.body?.chatid;
      if (chatid) await AibotBinding.updateOne({ chatid, status: 'active' }, { $set: { lastMsgAt: new Date() } });
    } catch { /* 统计失败不影响主流程 */ }
  }

  return {
    async start() {
      if (started) return;
      started = true;
      unhook = pool.onMessage(onFrame);
      await syncBots();
      syncTimer = setInterval(() => {
        syncBots().catch(() => {});
      }, BOT_SYNC_INTERVAL_MS);
      console.log('[aibot] 守护进程已启动(机器人同步周期 15s)');
      // 推送桥：backend 经 127.0.0.1 HTTP 委托本进程长连接推送（群/单聊）。
      // 启动失败不影响长连接与收消息主功能，仅记错误。
      try {
        bridgeServer = await startBridge({ pool });
      } catch (err) {
        console.error('[aibot] 推送桥启动失败（长连接与收消息不受影响）:', err.message);
      }
    },
    async stop() {
      started = false;
      if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
      unhook?.();
      await pool.stop();
      if (bridgeServer) {
        await new Promise((r) => bridgeServer.close(r));
        bridgeServer = null;
      }
    },
    syncBots, // 创建/删除机器人后可手动触发(跨进程场景主要靠周期同步)
    onFrame, // 测试直接注入帧
  };
}
