// src/services/alertService.mjs - 预警检测与推送
import Alert from '../models/Alert.mjs';
import AlertRule from '../models/AlertRule.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import User from '../models/User.mjs';
import dayjs from 'dayjs';
import * as wecomBot from './wecomBotService.mjs';
import { ensureBaselineAlertRules } from './alertRuleDefaults.mjs';
import MonitorList from '../models/MonitorList.mjs';
import { buildCompareAlertSignals, buildCompetitorAlertSignals } from './compareService.mjs';

const ALERT_TYPE_BY_METRIC = {
  price_change_pct: 'price_change',
  min_price: 'price_change',
  sold_out_rate: 'sold_out',
  consecutive_soldout_3d: 'sold_out',
  min_stock: 'stock_low',
  low_stock_count: 'stock_low',
  weekend_surge_pct: 'weekend_surge',
  competitor_price_below_mine: 'competitor_price',
  competitor_soldout_chance: 'competitor_opportunity',
  competitor_price_increase: 'competitor_price',
  competitor_price_decrease: 'competitor_price',
  competitor_stock_release: 'competitor_opportunity',
};

function roundAlertValue(n) {
  return Math.round(Number(n) * 100) / 100;
}

// 按用户配置分流推送通道。推送是异步增强，失败仅记日志，不影响告警落库。
// wecom_bot:用户级企微群机器人;aibot:按酒店群通知(webhook 主腿,卡片兑底);
// pushChannel 为空视为默认企微群通知:有群绑定走群,没有则回落用户级 webhook。
// 只有用户显式选「应用内」(pushChannel=app)才纯应用内展示，静默跳过外部推送。
export async function pushAlertNotification(user, rule, value, latest, prev, deps = defaultPushDeps()) {
  if (user?.pushChannel === 'wecom_bot') {
    return pushViaWecomBot(user, rule, value, latest, prev);
  }
  if (user?.pushChannel === 'app') {
    return { success: false, skipped: 'app_only' };
  }
  return pushViaAibot(user, rule, value, latest, prev, deps);
}

// aibot 通道依赖注入(守护进程外生产默认实现;测试注入桩)
function defaultPushDeps() {
  return {
    // 找该用户某酒店的群绑定(userId+hotelId 双键,防多用户同店互串),
    // 并解析出该绑定使用的集团机器人
    findActiveBindingByHotel: async (userId, hotelId) => {
      const AibotBinding = (await import('../models/AibotBinding.mjs')).default;
      const AibotBot = (await import('../models/AibotBot.mjs')).default;
      // lean 对象没有 select:false 字段——webhookKey 需显式 select
      const b = await AibotBinding.findOne({ userId, hotelId, status: { $in: ['active', 'pending'] } })
        .select('+webhookKey').lean();
      if (!b) return null;
      const bot = b.botRef
        ? await AibotBot.findOne({ _id: b.botRef }).select('+botSecret').lean()
        : null;
      return { ...b, bot };
    },
    findActiveIdentity: async (userId) => {
      const { default: AibotIdentity } = await import('../models/AibotIdentity.mjs');
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const identity = await AibotIdentity.findOne({ userId, status: 'active' }).sort({ updatedAt: -1 }).lean();
      if (!identity?.botRef || !identity.wecomUserid) return null;
      const bot = await AibotBot.findById(identity.botRef).select('botId').lean();
      return bot ? { ...identity, botId: bot.botId } : null;
    },
    sendAibotUserMsg: async (target, payload) => {
      const { sendAibotUserMsg } = await import('../aibot/outbound.mjs');
      return sendAibotUserMsg(target, payload);
    },
    sendAibotAlertCard: async (bindingCtx, payload) => {
      const { sendAibotAlertCard } = await import('./aibot/outbound.mjs');
      return sendAibotAlertCard(bindingCtx, payload);
    },
    sendWecomBotText: (key, opts) => wecomBot.sendWecomBotText(key, opts),
    // 群 webhook 主通道成败回写绑定,H5 才能看见通道失效红字。失败不抛,不影响推送主流程。
    recordBindingPushError: async (bindingId, message) => {
      if (!bindingId) return;
      const AibotBinding = (await import('../models/AibotBinding.mjs')).default;
      await AibotBinding.updateOne(
        { _id: bindingId },
        { $set: { lastError: String(message || '').slice(0, 200) } },
      ).catch(() => {});
    },
  };
}

// 单聊腿文案 = 群腿同源数据 + 个人化引导:严重度分级解读 + 可执行的下一步。
// text 无 markdown 语法(企微单聊长连接同 text 语义),保持纯文本。
// pushSingleNotification(兑底腿)与 pushSingleSupplement(双推腿)共用。
const SEVERITY_HINT = {
  high: '价格或库存正在出状况，建议马上处理',
  medium: '值得今天看完，不急但别拖',
  low: '小问题，有空再看就行',
};

function buildSingleAlertContent(rule, value, latest, prev, severity) {
  const base = wecomBot.buildWecomAlertContent({
    type: resolveAlertType(rule.metric),
    severity,
    title: rule?.name || '监控告警',
    detail: buildAlertDetailText(rule, value, latest, prev),
    actionUrl: `/hotel/${latest?.hotelId || ''}`,
  });
  const hotelName = latest?.hotelName || latest?.hotelId || '该门店';
  return [
    base,
    '',
    `💡 ${SEVERITY_HINT[severity]}。`,
    rule?.actionSuggestion
      ? `💡 这么做：${rule.actionSuggestion}`
      : `💡 这么做：直接回复「概览」看「${hotelName}」今天整体情况，或回「建议」拿调价参考`,
  ].join('\n');
}

async function pushSingleNotification(user, rule, value, latest, prev, deps) {
  if (typeof deps.findActiveIdentity !== 'function' || typeof deps.sendAibotUserMsg !== 'function') return null;
  const identity = await deps.findActiveIdentity(user?._id);
  if (!identity?.botId || !identity.wecomUserid) return null;
  const severity = ['low', 'medium', 'high'].includes(rule.severity) ? rule.severity : 'medium';
  const content = buildSingleAlertContent(rule, value, latest, prev, severity);
  const result = await deps.sendAibotUserMsg(
    { botId: identity.botId, userid: identity.wecomUserid },
    { content },
  );
  return result?.ok === true ? { success: true, channel: 'single_fallback' } : null;
}

async function pushSingleSupplement(user, rule, value, latest, prev, deps) {
  if (typeof deps.findActiveIdentity !== 'function' || typeof deps.sendAibotUserMsg !== 'function') return;
  const identity = await deps.findActiveIdentity(user?._id);
  if (!identity?.botId || !identity.wecomUserid) return;
  // 双推腿也用单聊专属文案(不是群文案原样转发):单聊场景要引导回复指令
  const severity = ['low', 'medium', 'high'].includes(rule.severity) ? rule.severity : 'medium';
  const content = buildSingleAlertContent(rule, value, latest, prev, severity);
  const result = await deps.sendAibotUserMsg(
    { botId: identity.botId, userid: identity.wecomUserid },
    { content },
  );
  if (result?.ok !== true) console.warn('[alert] 单聊双推失败:', result?.error || '发送失败');
}

// 智能机器人分支(企微群通知):群 webhook 主腿、机器人卡片兜底。
async function pushViaAibot(user, rule, value, latest, prev, deps) {
  const binding = await deps.findActiveBindingByHotel(user?._id, latest?.hotelId);
  if (binding === null || binding === undefined) {
    const single = await pushSingleNotification(user, rule, value, latest, prev, deps);
    if (single) return single;
    if (user?.wecomBotKey) return pushViaWecomBot(user, rule, value, latest, prev);
    return { success: false, skipped: 'no_channel' };
  }

  const type = resolveAlertType(rule.metric);
  const severity = ['low', 'medium', 'high'].includes(rule.severity) ? rule.severity : 'medium';
  const content = wecomBot.buildWecomAlertContent({
    type,
    severity,
    title: rule?.name || '监控告警',
    detail: buildAlertDetailText(rule, value, latest, prev),
    actionUrl: `/hotel/${latest?.hotelId || ''}`,
  });
  const errors = [];
  const bot = binding.bot || null;
  const pushCtx = {
    status: binding.status,
    chatid: binding.chatid,
    botId: bot?.botId || '',
    webhookKey: binding.webhookKey,
  };

  // 腿1(主):群 webhook 消息推送(text + @手机号)——已配 key 即走此腿,成功即完成。
  // 文案本身已带严重度 emoji,不再外加 🔔,避免「🔔 🔴【价格告警】」双图标。
  let wecomOk = false;
  if (pushCtx.webhookKey) {
    const r = await deps.sendWecomBotText(pushCtx.webhookKey, {
      content,
      mentionedMobileList: wecomBot.parseMentionMobiles(user.wecomMentionMobile),
    });
    wecomOk = r?.success === true;
    if (!wecomOk) errors.push(`webhook: ${r?.error || '发送失败'}`);
    // 成败都回写绑定:失败留红字,成功清掉历史红字。无桩时静默跳过(单测不强制)。
    if (typeof deps.recordBindingPushError === 'function') {
      await deps.recordBindingPushError(binding._id, wecomOk ? '' : (r?.error || 'webhook 发送失败'));
    }
    if (wecomOk) {
      if ((user?.alertPushMode || 'group') === 'both') {
        await pushSingleSupplement(user, rule, value, latest, prev, deps);
      }
      return { success: true };
    }
  }

  // 腿2(兑底):无 webhookKey 或其失败时,aibot 告警卡片(仅已激活群 + 机器人可用)
  let aibotOk = false;
  if (pushCtx.status === 'active' && pushCtx.chatid && bot) {
    const r = await deps.sendAibotAlertCard(pushCtx, { content, type, severity, ruleName: rule?.name, latest });
    aibotOk = r?.ok === true;
    if (!aibotOk) errors.push(`aibot: ${r?.error || '发送失败'}`);
  } else if (bot === null || bot === undefined) {
    errors.push('aibot: 机器人不可用(未配置或已删除)');
  } else {
    errors.push('aibot: 群未激活(pending)');
  }

  if (aibotOk) {
    if ((user?.alertPushMode || 'group') === 'both') {
      await pushSingleSupplement(user, rule, value, latest, prev, deps);
    }
    // webhookKey 存在但 webhook 失败、卡片兑底成功 → partial(主通道异常已兑底)
    return { success: true, partial: pushCtx.webhookKey ? true : undefined, error: errors.length ? errors.join('; ') : undefined };
  }

  // 双腿全失败:兜底用户级 webhook,再不济才算失败
  if (user?.wecomBotKey) return pushViaWecomBot(user, rule, value, latest, prev);
  return { success: false, error: errors.join('; ') || 'aibot 通道发送失败' };
}

// 企微群机器人分支
async function pushViaWecomBot(user, rule, value, latest, prev) {
  if (!user?.wecomBotKey) return { success: false, skipped: 'no_wecom_key' };

  const type = resolveAlertType(rule.metric);
  const severity = ['low', 'medium', 'high'].includes(rule.severity) ? rule.severity : 'medium';
  const content = wecomBot.buildWecomAlertContent({
    type,
    severity,
    title: rule?.name || '监控告警',
    detail: buildAlertDetailText(rule, value, latest, prev),
    actionUrl: `/hotel/${latest?.hotelId || ''}`,
  });

  const res = await wecomBot.sendWecomBotText(user.wecomBotKey, {
    content,
    mentionedMobileList: wecomBot.parseMentionMobiles(user.wecomMentionMobile),
  });
  if (!res.success) {
    console.error('[alert] 企微推送失败:', res.errorType, res.error);
  }
  return res;
}

// 告警详情文案:由规则与新旧值拼出人类可读的一行描述
function formatAlertOperator(rule) {
  const threshold = formatAlertMetricValue(rule.metric, rule.threshold);
  const thresholdMax = formatAlertMetricValue(rule.metric, rule.thresholdMax);
  switch (rule.operator) {
    case 'gt': return `高于 ${threshold}`;
    case 'gte': return `达到或超过 ${threshold}`;
    case 'lt': return `低于 ${threshold}`;
    case 'lte': return `不高于 ${threshold}`;
    case 'eq': return `等于 ${threshold}`;
    case 'between': return `介于 ${threshold} 至 ${thresholdMax}`;
    default: return '符合设定条件';
  }
}

function buildAlertDetailText(rule, value, latest, prev) {
  if (latest?.alertDetailText) {
    return [latest.alertDetailText, rule?.actionSuggestion ? `💡 这么做：${rule.actionSuggestion}` : ''].filter(Boolean).join('\n');
  }
  const hotelName = latest?.hotelName || '';
  const formatted = formatAlertMetricValue(rule.metric, value);
  const metricLabel = ALERT_METRIC_LABELS[rule.metric] || rule.metric || '指标';
  const parts = [hotelName, `${metricLabel} ${formatAlertOperator(rule)}`, `当前值 ${formatted}`];
  const minPrice = Number(latest?.minPrice || 0);
  if (minPrice > 0) parts.push(`最低价 ¥${minPrice}`);
  const prevPrice = Number(prev?.minPrice || 0);
  if (prevPrice > 0) parts.push(`前值 ¥${prevPrice}`);
  return parts.filter(Boolean).join(' / ');
}

const ALERT_METRIC_LABELS = {
  min_price: '最低价',
  price_change_pct: '价格变动幅度',
  weekend_surge_pct: '周末溢价幅度',
  sold_out_rate: '售罄率',
  consecutive_soldout_3d: '连续售罄天数',
  low_stock_count: '紧张房型数',
  min_stock: '最小库存',
  competitor_price_below_mine: '竞对价格低于我方',
  competitor_soldout_chance: '竞对售罄机会',
};

// 旧通道（微信公众号模板消息）已随「告警走企微群」重构下线：
// pushChannel==='app' 直接视为纯应用内展示，外部推送一律跳过。
// wechatMpService 本身仍服务微信登录/授权与 Admin 配置，此处不再引用。

export function resolveAlertType(metric) {
  return ALERT_TYPE_BY_METRIC[String(metric || '')] || 'custom';
}

export function formatAlertMetricValue(metric, value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  const rounded = roundAlertValue(num);
  if (/pct|rate/.test(String(metric || ''))) {
    return `${rounded}%`;
  }
  return `${rounded}`;
}

function evaluateRule(rule, value) {
  switch (rule.operator) {
    case 'gt': return value > Number(rule.threshold || 0);
    case 'gte': return value >= Number(rule.threshold || 0);
    case 'lt': return value < Number(rule.threshold || 0);
    case 'lte': return value <= Number(rule.threshold || 0);
    case 'eq': return value === Number(rule.threshold || 0);
    case 'between': {
      const min = Number(rule.threshold || 0);
      const max = Number(rule.thresholdMax ?? Number.MAX_SAFE_INTEGER);
      return value >= min && value <= max;
    }
    default: return false;
  }
}

export function buildMetricValue(metric, ctx) {
  const { latest, prev, recent3 } = ctx;
  switch (metric) {
    case 'min_price':
      return Number(latest?.minPrice || 0);
    case 'price_change_pct': {
      if (!prev?.minPrice || !latest?.minPrice) return null;
      return ((latest.minPrice - prev.minPrice) / prev.minPrice) * 100;
    }
    case 'sold_out_rate':
      return Number(latest?.soldOutRate || 0);
    case 'min_stock': {
      const rooms = latest?.rooms || [];
      const stocks = rooms.map((r) => Number(r.stock || 0)).filter((stock) => stock > 0);
      if (!stocks.length) return null;
      return Math.min(...stocks);
    }
    case 'low_stock_count': {
      const rooms = latest?.rooms || [];
      return rooms.filter(r => Number(r.stock || 0) > 0 && Number(r.stock || 0) <= 2).length;
    }
    case 'consecutive_soldout_3d': {
      // 连续3天售罄：用最新记录(今天)+往前数最多3天。缺天数据不阻断判断，
      // 只要可比的最近几天都高售罄即视为命中，避免昨日记缺失导致永远不触发。
      const scored = [
        latest,
        ...(recent3 || [])
          .filter((r) => String(r?.date) !== String(latest?.date))
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
      ]
        .filter((r) => r && Number.isFinite(Number(r?.soldOutRate)))
        .slice(0, 3);
      if (scored.length < 3) return 0;
      return scored.every((r) => Number(r.soldOutRate || 0) >= 90) ? 1 : 0;
    }
    case 'weekend_surge_pct': {
      const dow = dayjs().day();
      if (!(dow === 4 || dow === 5) || !prev?.minPrice || !latest?.minPrice) return null;
      return ((latest.minPrice - prev.minPrice) / prev.minPrice) * 100;
    }
    default:
      return null;
  }
}


/**
 * 采集完成后检测预警条件
 * @param {ObjectId} userId
 * @param {string} hotelId
 * @param {Object} latest - 最新采集记录
 */
// 对比类预警：竞对补采落库后触发。对比 metric 对所有套餐开放（免费留存钩子），
// 因此这里不做 user.plan === 'free' 排除；主店类指标仍由 checkAlerts 保留 pro+ 限制。
export async function checkCompareAlerts(userId, hotelId, latest) {
  const user = await User.findById(userId);
  if (!user || !user.isPlanActive()) return;

  await ensureBaselineAlertRules(userId);

  const monitor = await MonitorList.findOne({ userId, hotelId: String(hotelId) }).lean();
  if (!monitor) return;

  // 竞对列表：主店最新快照的 nearby（与 compare 口径一致）
  const myLatest = await ScrapeRecord.findOne({ userId, hotelId: String(hotelId) })
    .sort({ scrapedAt: -1 }).lean();
  if (!myLatest) return;
  const nearby = Array.isArray(myLatest.nearby) ? myLatest.nearby : [];
  if (!nearby.length) return;

  const previousNearbyRecord = await ScrapeRecord.findOne({
    userId, hotelId: String(hotelId), date: { $lt: myLatest.date },
    nearby: { $exists: true, $ne: [] },
  }).sort({ date: -1, scrapedAt: -1 }).lean();
  const historyStart = dayjs(myLatest.date).subtract(14, 'day').format('YYYY-MM-DD');
  const historyRecords = await ScrapeRecord.find({
    userId, hotelId: String(hotelId), date: { $gte: historyStart, $lt: myLatest.date },
    nearby: { $exists: true, $ne: [] },
  }).select({ date: 1, nearby: 1 }).sort({ date: 1, scrapedAt: 1 }).lean();
  const historyByName = new Map();
  for (const record of historyRecords) {
    for (const item of Array.isArray(record.nearby) ? record.nearby : []) {
      if (!item?.name || !(Number(item.minPrice) > 0)) continue;
      const rows = historyByName.get(item.name) || [];
      rows.push({ date: record.date, price: Number(item.minPrice) });
      historyByName.set(item.name, rows);
    }
  }
  const previousNearby = Array.isArray(previousNearbyRecord?.nearby) ? previousNearbyRecord.nearby : [];
  const currentStockRecords = [];
  const previousStockRecords = [];
  for (const n of nearby) {
    const compId = String(n.hotelId || n.providerHotelId || '');
    if (!compId) continue;
    const [current, previous] = await Promise.all([
      ScrapeRecord.findOne({ userId, hotelId: compId }).sort({ scrapedAt: -1 }).lean(),
      ScrapeRecord.findOne({ userId, hotelId: compId, date: { $lt: myLatest.date } }).sort({ date: -1, scrapedAt: -1 }).lean(),
    ]);
    if (current) currentStockRecords.push({ name: n.name || current.hotelName, hotelId: compId, soldOutRate: current.soldOutRate });
    if (previous) previousStockRecords.push({ name: n.name || previous.hotelName, hotelId: compId, soldOutRate: previous.soldOutRate });
  }
  const marketSignals = buildCompetitorAlertSignals(nearby, previousNearby, currentStockRecords, previousStockRecords);
  const marketRules = await AlertRule.find({
    userId, enabled: true,
    metric: { $in: ['competitor_price_increase', 'competitor_price_decrease', 'competitor_soldout_chance', 'competitor_stock_release'] },
    $or: [{ scope: 'global' }, { scope: 'hotel', hotelId }],
  }).lean();
  for (const rule of marketRules) {
    for (const signal of marketSignals) {
      let value = 0;
      if (rule.metric === 'competitor_price_increase') value = Math.max(0, Number(signal.priceDiff || 0));
      else if (rule.metric === 'competitor_price_decrease') value = Math.max(0, -Number(signal.priceDiff || 0));
      else if (rule.metric === 'competitor_soldout_chance') value = Number(signal.soldOutRate ?? 0);
      else if (rule.metric === 'competitor_stock_release' && signal.stockReleased) value = 1;
      if (!value || !evaluateRule(rule, value)) continue;
      const since = new Date(Date.now() - Math.max(1, Number(rule.cooldownMinutes || 60)) * 60000);
      const exists = await Alert.findOne({
        userId, hotelId, ruleId: rule._id, 'basis.competitorName': signal.name,
        $or: [{ sentAt: { $gte: since } }, { lastSeenAt: { $gte: since } }],
      });
      if (exists) continue;
      const direction = signal.priceDiff > 0 ? '涨价' : '降价';
      let detail;
      if (rule.metric === 'competitor_stock_release') {
        detail = `竞对「${signal.name}」售罄率从 ${signal.previousSoldOutRate}% 降至 ${signal.soldOutRate}%，可能新增可售房量。`;
      } else if (rule.metric === 'competitor_soldout_chance') {
        detail = `竞对「${signal.name}」售罄率已达 ${signal.soldOutRate}%，接近满房。`;
      } else {
        detail = `竞对「${signal.name}」${direction} ¥${Math.abs(signal.priceDiff)}，今日 ¥${signal.currentPrice}，昨日 ¥${signal.previousPrice}。`;
        const history = historyByName.get(signal.name) || [];
        const sevenDayStart = dayjs(myLatest.date).subtract(7, 'day').format('YYYY-MM-DD');
        const lastSevenDays = history.filter((row) => row.date >= sevenDayStart);
        if (lastSevenDays.length) {
          const prices = lastSevenDays.map((row) => row.price);
          const min = Math.min(...prices);
          const max = Math.max(...prices);
          const outOfRange = signal.currentPrice < min || signal.currentPrice > max;
          const rangeLabel = signal.currentPrice < min ? '低于' : '高于';
          detail += `\n${outOfRange ? `⚠️ ${rangeLabel}` : '处于'}近7天价格区间 ¥${min}~¥${max}${outOfRange ? '，属于大动作' : '，属于常规波动'}。`;
        }
        const weekAgo = dayjs(myLatest.date).subtract(7, 'day').format('YYYY-MM-DD');
        const sameDay = history.slice().reverse().find((row) => row.date === weekAgo);
        if (sameDay) detail += `上周同日 ¥${sameDay.price}。`;
      }
      const { alert: created, isNew } = await recordOrAggregateAlert({
        userId, hotelId, hotelName: latest?.hotelName || myLatest.hotelName || '',
        type: resolveAlertType(rule.metric), ruleId: rule._id, scrapeRecordId: myLatest._id || null,
        ruleName: rule.name, title: `${latest?.hotelName || myLatest.hotelName || ''} · ${rule.name}`,
        detail, severity: rule.severity || 'medium',
        basis: {
          metric: rule.metric, value, operator: rule.operator, threshold: rule.threshold,
          competitorHotelId: signal.hotelId, competitorName: signal.name,
          previousPrice: signal.previousPrice, currentPrice: signal.currentPrice,
          priceDiff: signal.priceDiff, previousSoldOutRate: signal.previousSoldOutRate,
          soldOutRate: signal.soldOutRate, eventDate: myLatest.date || null,
          eventSlot: myLatest.scrapedAt || null, eventScope: 'today',
        },
        actionSuggestion: rule.actionSuggestion || '',
        actionUrl: signal.hotelId ? `/circle/competitor/${signal.hotelId}` : '/circle',
        sentAt: new Date(),
      });
      const pushLatest = { ...latest, alertDetailText: detail };
      if (isNew && rule.notifyMode !== 'silent') {
        Promise.resolve().then(() => pushAlertNotification(user, rule, value, pushLatest, myLatest))
          .then(async (res) => {
            if (res?.success === true) await Alert.findByIdAndUpdate(created._id, { pushStatus: 'pushed', pushedAt: new Date(), pushError: '' });
            else if (res?.skipped) await Alert.findByIdAndUpdate(created._id, { pushStatus: 'skipped', pushSkipped: res.skipped, pushError: '' });
          }).catch(async (err) => {
            await Alert.findByIdAndUpdate(created._id, { pushStatus: 'failed', pushError: String(err?.message || err).slice(0, 500) }).catch(() => {});
          });
      }
    }
  }

  // 竞对房型数据：各竞对最新独立 ScrapeRecord
  const compRecords = [];
  for (const n of nearby) {
    const compId = String(n.hotelId || n.providerHotelId || '');
    if (!compId) continue;
    const rec = await ScrapeRecord.findOne({ userId, hotelId: compId })
      .sort({ scrapedAt: -1 }).lean();
    if (rec && Array.isArray(rec.rooms) && rec.rooms.length) {
      compRecords.push({
        hotelId: compId,
        hotelName: n.name || rec.hotelName || '',
        minPrice: rec.minPrice ?? n.minPrice ?? null,
        soldOutRate: rec.soldOutRate ?? null,
        rooms: rec.rooms,
      });
    }
  }
  if (!compRecords.length) return;

  const signals = buildCompareAlertSignals(
    { minPrice: myLatest.minPrice, rooms: myLatest.rooms },
    compRecords
  );
  if (!signals.length) return;

  const rules = await AlertRule.find({
    userId,
    enabled: true,
    metric: { $in: ['competitor_price_below_mine'] },
    $or: [{ scope: 'global' }, { scope: 'hotel', hotelId }],
  }).lean();

  for (const rule of rules) {
    for (const sig of signals) {
      // 价格低于我：竞对同类房型价格差额达到绝对金额阈值。
      let value = 0;
      if (rule.metric === 'competitor_price_below_mine' && sig.gapPct < 0) value = Math.max(0, Math.round((sig.myPrice - sig.compPrice) * 10) / 10);
      if (!value || !evaluateRule(rule, Number(value))) continue;

      const cooldown = Math.max(1, Number(rule.cooldownMinutes || 60));
      const since = new Date(Date.now() - cooldown * 60 * 1000);
      const exists = await Alert.findOne({
        userId, hotelId, ruleId: rule._id,
        'basis.competitorHotelId': sig.competitorHotelId,
        $or: [
          { sentAt: { $gte: since } },
          { lastSeenAt: { $gte: since } },
        ],
      });
      if (exists) continue;

      const hotelName = latest?.hotelName || myLatest.hotelName || '';
      const gapYuan = Math.round((sig.myPrice - sig.compPrice) * 10) / 10;
      const detail = `竞对「${sig.competitorName}」${sig.roomName} ¥${sig.compPrice}，比你低 ¥${gapYuan}。`;

      const { alert: created, isNew } = await recordOrAggregateAlert({
        userId,
        hotelId,
        hotelName,
        type: resolveAlertType(rule.metric),
        ruleId: rule._id,
        scrapeRecordId: myLatest?._id || null,
        ruleName: rule.name,
        title: `${hotelName} · ${rule.name}`,
        detail,
        severity: rule.severity || 'medium',
        basis: {
          metric: rule.metric,
          value: Number(value),
          operator: rule.operator,
          threshold: rule.threshold,
          thresholdMax: rule.thresholdMax ?? null,
          competitorHotelId: sig.competitorHotelId,
          competitorName: sig.competitorName,
          roomName: sig.roomName,
          myPrice: sig.myPrice,
          competitorPrice: sig.compPrice,
          gapPct: sig.gapPct,
          soldOutRate: sig.soldOutRate,
          eventDate: myLatest.date || null,
          eventSlot: myLatest.scrapedAt || null,
          eventScope: 'today',
        },
        actionSuggestion: rule.actionSuggestion || '',
        actionUrl: `/circle/competitor/${sig.competitorHotelId}`,
        sentAt: new Date(),
      });

      // 仅新告警触发推送通道（避免同一天重复推送打扰用户）
      if (isNew && rule.notifyMode !== 'silent') {
        const alertId = created._id;
        const pushLatest = { ...latest, alertDetailText: detail };
        Promise.resolve()
          .then(() => pushAlertNotification(user, rule, Number(value), pushLatest, myLatest))
          .then(async (res) => {
            if (res?.success === true) {
              await Alert.findByIdAndUpdate(alertId, { pushStatus: 'pushed', pushedAt: new Date(), pushError: '' });
            } else if (res?.skipped) {
              await Alert.findByIdAndUpdate(alertId, { pushStatus: 'skipped', pushSkipped: res.skipped, pushError: '' });
            }
          })
          .catch(async (err) => {
            await Alert.findByIdAndUpdate(alertId, { pushStatus: 'failed', pushError: String(err?.message || err).slice(0, 500) }).catch(() => {});
          });
      }

      console.log(`[alert] 对比预警: ${detail}`);
    }
  }
}

export async function checkAlerts(userId, hotelId, latest) {
  const user = await User.findById(userId);
  if (!user || !user.isPlanActive() || user.plan === 'free') return;

  await ensureBaselineAlertRules(userId);

  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  const prev = await ScrapeRecord.findOne(
    { userId, hotelId, date: yesterday },
    { minPrice: 1, soldOutRate: 1 }
  ).sort({ scrapedAt: -1 });

  const since3 = dayjs().subtract(3, 'day').format('YYYY-MM-DD');
  const recent3 = await ScrapeRecord.find(
    { userId, hotelId, date: { $gte: since3 } },
    { soldOutRate: 1 }
  );

  const rules = await AlertRule.find({
    userId,
    enabled: true,
    $or: [
      { scope: 'global' },
      { scope: 'hotel', hotelId },
    ],
  }).lean();

  const ctx = { latest, prev, recent3 };

  for (const rule of rules) {
    const value = buildMetricValue(rule.metric, ctx);
    if (value === null || value === undefined || Number.isNaN(value)) continue;
    if (!evaluateRule(rule, Number(value))) continue;

    const cooldown = Math.max(1, Number(rule.cooldownMinutes || 60));
    const since = dayjs().subtract(cooldown, 'minute').toDate();
    const exists = await Alert.findOne({
      userId,
      hotelId,
      ruleId: rule._id,
      $or: [
        { sentAt: { $gte: since } },
        { lastSeenAt: { $gte: since } },
      ],
    });
    if (exists) continue;

    const metricLabelMap = {
      min_price: '最低价',
      price_change_pct: '价格变动',
      sold_out_rate: '售罄率',
      min_stock: '最小库存',
      low_stock_count: '紧张房型数',
      consecutive_soldout_3d: '连续3天高售罄',
      weekend_surge_pct: '周末涨幅',
    };

    const metricLabel = metricLabelMap[rule.metric] || rule.metric;
    const displayVal = formatAlertMetricValue(rule.metric, value);
    const title = `${latest.hotelName} · ${rule.name}`;
    const detail = `${metricLabel} 当前值 ${displayVal}，${formatAlertOperator(rule)}`;

    const { alert: created, isNew } = await recordOrAggregateAlert({
      userId,
      hotelId,
      hotelName: latest.hotelName,
      type: resolveAlertType(rule.metric),
      ruleId: rule._id,
      scrapeRecordId: latest?._id || null,
      ruleName: rule.name,
      title,
      detail,
      severity: rule.severity || 'medium',
      basis: {
        metric: rule.metric,
        value: Number(value),
        previousValue: rule.metric === 'price_change_pct' ? Number(prev?.minPrice || 0) : null,
        currentValue: rule.metric === 'price_change_pct' ? Number(latest?.minPrice || 0) : null,
        roomName: rule.metric === 'price_change_pct'
          ? ((latest?.rooms || []).filter((r) => Number(r?.minPrice || 0) > 0).sort((a, b) => Number(a.minPrice || 0) - Number(b.minPrice || 0))[0]?.name || '')
          : '',
        operator: rule.operator,
        threshold: rule.threshold,
        thresholdMax: rule.thresholdMax ?? null,
        eventDate: latest?.date || null,
        eventSlot: latest?.scrapedAt || null,
        eventScope: 'today',
      },
      actionSuggestion: rule.actionSuggestion || '',
      actionUrl: `/hotel/${hotelId}`,
      sentAt: new Date(),
    });

    // 仅新告警触发推送通道（避免同一天重复推送打扰用户）
    if (isNew && rule.notifyMode !== 'silent') {
      const alertId = created._id;
      Promise.resolve()
        .then(() => pushAlertNotification(user, rule, Number(value), latest, prev))
        .then(async (res) => {
          if (res?.success === true) {
            await Alert.findByIdAndUpdate(alertId, { pushStatus: 'pushed', pushedAt: new Date(), pushError: '' });
          } else if (res?.skipped) {
            await Alert.findByIdAndUpdate(alertId, { pushStatus: 'skipped', pushSkipped: res.skipped, pushError: '' });
            console.log(`[alert] 跳过微信推送: ${res.skipped}`);
          } else if (res?.error) {
            await Alert.findByIdAndUpdate(alertId, { pushStatus: 'failed', pushError: String(res.error).slice(0, 500), pushedAt: new Date() });
          }
        })
        .catch(async (err) => {
          await Alert.findByIdAndUpdate(alertId, { pushStatus: 'failed', pushError: String(err?.message || err).slice(0, 500), pushedAt: new Date() }).catch(() => {});
          console.error('[alert] 微信推送异常:', err?.message);
        });
    }

    console.log(`[alert] 🔔 ${title}`);
  }
}

/**
 * 记录新告警或累加聚合当天已存在的同规则告警（P0 治理核心）
 * 去重维度：同一用户 + 酒店 + 规则 + （竞对告警时）竞对酒店，在同一自然日（today）
 * 若已存在 pending 告警，则不再创建新行，而是累加 occurrenceCount 并更新最新状态。
 * 竞对告警必须把 basis.competitorHotelId 纳入去重键：否则竞对 B 的降价
 * 会覆盖竞对 A 当天已存在的告警明细（张冠李戴），且误判 isNew=false 跳过推送。
 */
export async function recordOrAggregateAlert(payload) {
  const {
    userId,
    hotelId,
    ruleId,
    type,
    hotelName = '',
    ruleName = '',
    title,
    detail,
    severity = 'medium',
    basis = null,
    actionSuggestion = '',
    actionUrl = '',
    scrapeRecordId = null,
    sentAt = new Date(),
  } = payload;

  const startOfDay = dayjs(sentAt).startOf('day').toDate();
  const endOfDay = dayjs(sentAt).endOf('day').toDate();

  // 查找当天同 rule 的 pending 告警（竞对告警按竞对酒店细分去重）
  const competitorHotelId = basis?.competitorHotelId || null;
  const matchExisting = {
    userId,
    hotelId,
    ruleId: ruleId || null,
    status: 'pending',
    sentAt: { $gte: startOfDay, $lte: endOfDay },
  };
  if (competitorHotelId) {
    matchExisting['basis.competitorHotelId'] = competitorHotelId;
  } else {
    // 非竞对告警：排除竞对告警行，防止误匹配到同规则的竞对记录
    matchExisting['basis.competitorHotelId'] = null;
  }
  const existing = await Alert.findOne(matchExisting);

  if (existing) {
    // 累加次数，刷新最新明细与时间
    const updated = await Alert.findByIdAndUpdate(
      existing._id,
      {
        $inc: { occurrenceCount: 1 },
        $set: {
          detail,
          title,
          basis,
          actionSuggestion,
          actionUrl,
          scrapeRecordId,
          lastSeenAt: sentAt,
        },
      },
      { new: true }
    );
    return { alert: updated, isNew: false };
  }

  // 首次触发：新建告警行
  const created = await Alert.create({
    userId,
    hotelId,
    hotelName,
    type,
    ruleId: ruleId || null,
    scrapeRecordId,
    ruleName,
    title,
    detail,
    severity,
    status: 'pending',
    basis,
    actionSuggestion,
    actionUrl,
    occurrenceCount: 1,
    firstSeenAt: sentAt,
    lastSeenAt: sentAt,
    sentAt,
  });

  return { alert: created, isNew: true };
}

/**
 * 告警生命周期归档任务（P0-3 止血治理）
 * 将超过指定天数（默认 7 天）仍为 pending 的老告警自动流转为 expired 状态。
 * 防止历史告警无限制膨胀、永久占用用户的待办视线。
 */
export async function archiveExpiredAlerts(options = {}) {
  const { days = 7, userId = null } = options;
  const cutoff = dayjs().subtract(Number(days), 'day').toDate();

  const query = {
    status: { $in: ['pending', 'processing'] },
    sentAt: { $lt: cutoff },
  };
  if (userId) query.userId = userId;

  const res = await Alert.updateMany(query, {
    $set: { status: 'expired' },
  });

  return res.modifiedCount || 0;
}

