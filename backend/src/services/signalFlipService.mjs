// src/services/signalFlipService.mjs
// 信号翻转主动推送（2026-10-19）
//
// 为什么需要：建议原是被动查询（用户发「建议」才看）。但市场突变等不到明天早上——
// 三家对手同时降价、自己价格跌破历史低位，这类时刻值得主动喊一声。
//
// 防骚扰铁律：
// 1. 只在状态「翻转」时推，持续同状态不重复（对比上次采集的信号快照）
// 2. 首次采集不推（无上次状态 → 避免开箱即刷屏）
// 3. 同店同类型翻转有冷却期（由调用方通过 OperationLog 记录实现）
// 4. unknown/缺失状态一律不触发

/** 翻转规则表：from → to 才算翻转，并给出推送话术 */
const FLIP_RULES = [
  {
    key: 'market_cooling',
    severity: 'high',
    match: (prev, cur) => prev.marketTemp === 'stable' && cur.marketTemp === 'cooling',
  },
  {
    key: 'market_warming',
    severity: 'high',
    match: (prev, cur) => (prev.marketTemp === 'cooling' || prev.marketTemp === 'stable')
      && cur.marketTemp === 'warming',
  },
  {
    key: 'self_price_low',
    severity: 'medium',
    match: (prev, cur) => (prev.selfPricePosition === 'mid' || prev.selfPricePosition === 'high')
      && cur.selfPricePosition === 'low',
  },
  {
    key: 'self_price_high',
    severity: 'medium',
    match: (prev, cur) => (prev.selfPricePosition === 'mid' || prev.selfPricePosition === 'low')
      && cur.selfPricePosition === 'high',
  },
];

/**
 * 对比两次采集的信号快照，返回发生的翻转。
 * @param {object|null} prev 上次快照 { marketTemp, selfPricePosition }
 * @param {object} cur 本次快照
 */
export function detectSignalFlips(prev, cur) {
  if (!prev || !cur || typeof prev !== 'object' || typeof cur !== 'object') return [];
  // 首次采集：没有有效上次状态 → 不推
  const hasPrevState = prev.marketTemp != null || prev.selfPricePosition != null;
  if (!hasPrevState) return [];
  // 本次没有有效状态 → 不推
  if (cur.marketTemp == null && cur.selfPricePosition == null) return [];
  // unknown 视为无效
  const clean = (o) => ({
    marketTemp: o?.marketTemp && o.marketTemp !== 'unknown' ? o.marketTemp : null,
    selfPricePosition: o?.selfPricePosition && o.selfPricePosition !== 'unknown' ? o.selfPricePosition : null,
  });
  const p = clean(prev);
  const c = clean(cur);
  if (p.marketTemp == null && p.selfPricePosition == null) return [];

  const flips = [];
  for (const rule of FLIP_RULES) {
    // 相关字段任一为 null 时 match 自然为 false（严格相等比较）
    if (rule.match(p, c)) {
      flips.push({ key: rule.key, severity: rule.severity });
    }
  }
  return flips;
}

/**
 * 生成翻转推送文案。未知类型返回空串（不推垃圾）。
 * @param {{key:string, severity:string}} flip
 * @param {object} ctx { hotelName, marketTrendPct, undercutCount, selfPercentile }
 */
export function buildFlipMessage(flip, ctx = {}) {
  const name = ctx?.hotelName || '你的店';
  switch (flip?.key) {
    case 'market_cooling': {
      const pct = Number.isFinite(Number(ctx?.marketTrendPct)) ? Math.abs(Math.round(Number(ctx.marketTrendPct))) : null;
      const cnt = Number.isFinite(Number(ctx?.undercutCount)) ? Math.round(Number(ctx.undercutCount)) : null;
      const detail = pct != null ? `（整体降了约 ${pct}%）` : '';
      const who = cnt != null && cnt > 0 ? `圈内 ${cnt} 家对手` : '周围对手';
      return `⚠️ **${name}：对手开始集体降价了**\n${who}最近在往下调价${detail}。\n先别急着跟着降——你一降他们大概率也降，最后谁都多卖不出房。除非订单明显减少，否则先保住价。\n💡 回「建议」看详细判断。`;
    }
    case 'market_warming': {
      const pct = Number.isFinite(Number(ctx?.marketTrendPct)) ? Math.round(Number(ctx.marketTrendPct)) : null;
      const detail = pct != null && pct > 0 ? `（整体涨了约 ${pct}%）` : '';
      return `📈 **${name}：市场在回暖**\n对手最近在集体涨价${detail}，提价窗口来了。\n如果你的价格还压在低位，现在可以小步往上调一点，跟上市场。\n💡 回「建议」看具体提到多少。`;
    }
    case 'self_price_low': {
      const pctile = Number.isFinite(Number(ctx?.selfPercentile)) ? Math.round(Number(ctx.selfPercentile)) : null;
      const detail = pctile != null ? `（第 ${pctile} 个百分位）` : '';
      return `🔻 **${name}：价格跌到自己近一月低位**\n你现在的价格在自己近一个月里属于最低档${detail}，再往下砍就是白送钱。\n如果订单还正常，建议守住现价；要动就动那些还挂在高位的房型。\n💡 回「建议」看今天具体怎么调。`;
    }
    case 'self_price_high': {
      const pctile = Number.isFinite(Number(ctx?.selfPercentile)) ? Math.round(Number(ctx.selfPercentile)) : null;
      const detail = pctile != null ? `（第 ${pctile} 个百分位）` : null;
      return `🔺 **${name}：价格挂到自己近一月高位**\n你的价格已经处在自己近一个月的高位${detail ? detail : ''}。\n注意看看对手有没有比你便宜——如果客人开始往对手那边跑，可以适度回调。\n💡 回「建议」看要不要调。`;
    }
    default:
      return '';
  }
}

/**
 * 翻转推送接入层：门控 + 冷却 + 推送 + 记账。
 *
 * 门控逻辑（任何一条不满足就闭嘴）：
 * - 用户存在且启用
 * - 通知模式不是 'daily'（选了只在日报时看，就别打扰）；'every'/'alerts_only' 都推——
 *   翻转本质上就是告警，选 alerts_only 的人正是想看这类提醒
 * - 有上次采集快照（首次采集不推）
 * - 确实发生翻转
 * - 同店同类型在冷却期内没推过
 *
 * 永不抛错：采集流程不能因为推送失败而断。
 */
export async function maybePushSignalFlip({ userId, hotelId, hotelName, current }, deps = {}) {
  const COOLDOWN_HOURS = 12;
  try {
    const findUser = deps.findUser || (async (id) => {
      const { default: User } = await import('../models/User.mjs');
      return User.findById(id).lean();
    });
    const user = await findUser(userId);
    if (!user || user.isActive === false) return { pushed: 0, reason: 'no_user' };

    const mode = user.scrapeNotifyMode || 'every';
    if (mode === 'daily') return { pushed: 0, reason: 'notify_off' };

    const findPrevRecord = deps.findPrevRecord || (async (uid, hid, excludeId) => {
      const { default: ScrapeRecord } = await import('../models/ScrapeRecord.mjs');
      const q = { userId: uid, hotelId: hid };
      // 调用时本次记录已落库，必须排除它才能拿到真正的「上次」
      if (excludeId) q._id = { $ne: excludeId };
      return ScrapeRecord.findOne(q)
        .sort({ scrapedAt: -1 })
        .select('pointAdvice.basis')
        .lean();
    });
    // 调用方传入的 current 是「本次刚写入的」，所以上次 = 排除本次后的最新一条
    const prev = await findPrevRecord(userId, hotelId, deps.excludeRecordId);
    const prevBasis = prev?.pointAdvice?.basis || null;
    if (!prevBasis) return { pushed: 0, reason: 'no_prev' };

    const flips = detectSignalFlips(prevBasis, current || {});
    if (!flips.length) return { pushed: 0, reason: 'no_flip' };

    const countRecentFlipPush = deps.countRecentFlipPush || (async (uid, hid, key) => {
      const { default: OperationLog } = await import('../models/OperationLog.mjs');
      const since = new Date(Date.now() - COOLDOWN_HOURS * 3600 * 1000);
      return OperationLog.countDocuments({
        userId: uid,
        action: 'signal_flip.push',
        target: `${hid}:${key}`,
        createdAt: { $gte: since },
      });
    });

    const logOp = deps.logOp || (async (doc) => {
      const { default: OperationLog } = await import('../models/OperationLog.mjs');
      return OperationLog.create(doc);
    });

    const sendFlip = deps.sendFlip || (async ({ userId: uid, content, title }) => {
      const { findActiveUserIdentity, sendRichByTarget } = await import('./userNotificationDispatch.mjs');
      const identity = await findActiveUserIdentity(uid);
      if (!identity) return { ok: false, error: 'no_identity' };
      const isFeishu = !!(identity.appId && identity.openId);
      const target = isFeishu
        ? { appId: identity.appId, openId: identity.openId }
        : { botId: identity.botId, userid: identity.wecomUserid };
      return sendRichByTarget(target, { content, title });
    });

    let pushed = 0;
    // 同一次采集可能同时发生多个翻转（如市场转冷 + 自己涨到高位）→
    // 合并成一条推送，避免老板一次收到三四条消息。
    const pending = [];
    for (const flip of flips) {
      const recent = await countRecentFlipPush(userId, hotelId, flip.key);
      if (recent > 0) continue;

      const content = buildFlipMessage(flip, {
        hotelName,
        marketTrendPct: current?.marketTrendPct,
        undercutCount: current?.undercutCount,
        selfPercentile: current?.selfPercentile,
      });
      if (!content) continue;
      pending.push({ flip, content });
    }
    if (!pending.length) return { pushed: 0, reason: 'cooldown' };

    // 合并：第一条带完整详情，后续只保留标题行（正文重复会刷屏）
    const mergedContent = pending.length === 1
      ? pending[0].content
      : pending.map(p => p.content).join('\n\n———\n\n');

    const r = await sendFlip({ userId, content: mergedContent, title: `${hotelName} 市场变化提醒` });
    if (r?.ok === true) {
      pushed = pending.length;
      // 逐个记冷却（每个类型独立冷却，不然下次另一种翻转会被误拦）
      for (const p of pending) {
        try {
          await logOp({
            userId,
            action: 'signal_flip.push',
            target: `${hotelId}:${p.flip.key}`,
            result: 'success',
            detail: { hotelId, key: p.flip.key, severity: p.flip.severity },
          });
        } catch {}
      }
    }
    return pushed > 0 ? { pushed } : { pushed: 0, reason: 'send_failed' };
  } catch (err) {
    return { pushed: 0, error: err?.message || 'flip_push_error' };
  }
}

export default { detectSignalFlips, buildFlipMessage, maybePushSignalFlip };
