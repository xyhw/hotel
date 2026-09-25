// src/services/alertService.mjs - 预警检测与推送
import Alert from '../models/Alert.mjs';
import AlertRule from '../models/AlertRule.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import User from '../models/User.mjs';
import dayjs from 'dayjs';
import * as wechatMp from './wechatMpService.mjs';
import { ensureBaselineAlertRules } from './alertRuleDefaults.mjs';

const ALERT_TYPE_BY_METRIC = {
  price_change_pct: 'price_change',
  sold_out_rate: 'sold_out',
  consecutive_soldout_3d: 'sold_out',
  min_stock: 'stock_low',
  low_stock_count: 'stock_low',
  weekend_surge_pct: 'weekend_surge',
  competitor_price_below_mine: 'competitor_price',
  competitor_soldout_chance: 'competitor_opportunity',
};

function roundAlertValue(n) {
  return Math.round(Number(n) * 100) / 100;
}

// 按告警 metric 映射到微信模板推送函数。推送是异步增强，失败仅记日志，不影响告警落库。
async function pushAlertNotification(user, rule, value, latest, prev) {
  const openid = user?.wechatOpenId || user?.openid;
  if (!openid) return { success: false, skipped: 'no_openid' };

  const detailUrl = `/hotel/${latest?.hotelId || ''}`;
  const hotelName = latest?.hotelName || '';
  const minRoom = (latest?.rooms || [])
    .filter((r) => Number(r?.minPrice || 0) > 0)
    .sort((a, b) => Number(a.minPrice || 0) - Number(b.minPrice || 0))[0];

  const params = { openid, hotelName, detailUrl };

  let fn = null;
  switch (rule.metric) {
    case 'min_price':
    case 'price_change_pct':
    case 'weekend_surge_pct':
      fn = wechatMp.sendPriceAlertMessage;
      Object.assign(params, {
        changeType: Number(value) >= 0 ? 'up' : 'down',
        changePercent: Math.abs(Number(value)),
        oldPrice: Number(prev?.minPrice || 0),
        newPrice: Number(latest?.minPrice || 0),
      });
      break;
    case 'sold_out_rate':
    case 'consecutive_soldout_3d':
    case 'low_stock_count':
    case 'min_stock':
      fn = wechatMp.sendStockAlertMessage;
      Object.assign(params, {
        roomType: minRoom?.name || rule.name || '紧张房型',
        stock: Number(value),
      });
      break;
    default:
      return { success: false, skipped: 'no_mapping' };
  }

  try {
    const result = await fn(params);
    if (result?.success === false && result?.error === '模板未配置') {
      return { success: false, skipped: 'template_not_configured' };
    }
    return result;
  } catch (err) {
    console.error('[alert] 微信模板推送失败:', err.message);
    return { success: false, error: err.message };
  }
}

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
      const stocks = rooms.map(r => Number(r.stock || 0));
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
export async function checkAlerts(userId, hotelId, latest) {
  const user = await User.findById(userId);
  if (!user || !user.isPlanActive() || user.plan === 'free') return;

  await ensureBaselineAlertRules(userId);

  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  const prev = await ScrapeRecord.findOne(
    { userId, hotelId, date: yesterday },
    { minPrice: 1, soldOutRate: 1 }
  );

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
      sentAt: { $gte: since },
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
    const thresholdText = formatAlertMetricValue(rule.metric, rule.threshold);
    const thresholdMaxText = formatAlertMetricValue(rule.metric, rule.thresholdMax);

    const title = `${latest.hotelName} · ${rule.name}`;
    const detail = `${metricLabel} 当前值 ${displayVal}，命中规则 ${rule.operator} ${thresholdText}${rule.operator === 'between' ? ` ~ ${thresholdMaxText}` : ''}`;

    const created = await Alert.create({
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
      status: 'pending',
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

    // 异步推送，不阻塞告警检测主流程；推送结果异步回写 Alert.pushStatus*
    if (rule.notifyMode !== 'silent') {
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
