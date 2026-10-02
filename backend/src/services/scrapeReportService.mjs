// 采集播报服务：每次采集完成后向用户推送「数据加工报告」
// 与告警通知线（Alert/webhook text）严格区分：播报不走 Alert 集合、不做同日去重
import dayjs from 'dayjs';
import User from '../models/User.mjs';
import AibotBinding from '../models/AibotBinding.mjs';
import AibotBot from '../models/AibotBot.mjs';
import OperationLog from '../models/OperationLog.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import MonitorList from '../models/MonitorList.mjs';
import { sendWecomBotMarkdown, sendWecomBotText, parseMentionMobiles } from './wecomBotService.mjs';

// 播报频率三档
export const SCRAPE_NOTIFY_MODES = ['every', 'daily', 'alerts_only'];

// 可注入依赖（便于单测）
function defaultDeps() {
  return {
    findUser: async (userId) => User.findById(userId).lean(),
    findActiveBindingByHotel: async (userId, hotelId) => {
      const b = await AibotBinding.findOne({
        userId,
        hotelId,
        status: { $in: ['active', 'pending'] },
      })
        .select('+webhookKey')
        .lean();
      if (!b) return null;
      const bot = b.botRef
        ? await AibotBot.findOne({ _id: b.botRef }).select('+botSecret').lean()
        : null;
      return { ...b, bot };
    },
    findRecord: async (id) => ScrapeRecord.findById(id).select('-raw').lean(),
    findPrevRecord: async (userId, hotelId, scrapedAt) =>
      ScrapeRecord.findOne({ userId, hotelId, scrapedAt: { $lt: scrapedAt } })
        .select('-raw')
        .sort({ scrapedAt: -1 })
        .lean(),
    findMonitor: async (userId, hotelId) =>
      MonitorList.findOne({ userId, hotelId }).lean(),
    sendMarkdown: async (key, content) => sendWecomBotMarkdown(key, { content }),
    sendText: async (key, content, mobileList) =>
      sendWecomBotText(key, { content, mentionedMobileList: mobileList }),
    logOp: async (doc) => OperationLog.create(doc),
    genDailyReport: async (userId, hotelId) => {
      // 动态引入，避免循环依赖
      const mod = await import('./aiDailyReportService.mjs');
      return mod.generateDailyReport(userId, hotelId);
    },
    now: () => new Date(),
  };
}

// 取当前时间在 Asia/Shanghai 的小时数（0-23）
// 上海无夏令时，固定 UTC+8，直接用算术换算，避免依赖 locale 输出格式。
export function shanghaiHour(date = new Date()) {
  return new Date(date.getTime() + 8 * 3600 * 1000).getUTCHours();
}

// 当天（Asia/Shanghai）起点的 UTC Date
export function shanghaiDayStart(date = new Date()) {
  // 上海无夏令时，固定 UTC+8
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  const dayStr = shifted.toISOString().slice(0, 10);
  return new Date(`${dayStr}T00:00:00.000+08:00`);
}

// 解析可用推送通道：群绑定 webhook > 用户级群机器人
export async function resolveReportChannel(user, hotelId, deps = defaultDeps()) {
  const binding = await deps.findActiveBindingByHotel(user._id, hotelId);
  if (binding && binding.webhookKey) {
    return {
      kind: 'binding',
      key: binding.webhookKey,
      botName: binding.bot?.name || '',
      hotelName: binding.hotelName || '',
    };
  }
  if (user.wecomBotKey) {
    return {
      kind: 'user',
      key: user.wecomBotKey,
      mobileList: parseMentionMobiles(user.wecomMentionMobile),
    };
  }
  return null;
}

function fmtPrice(v) {
  if (v === null || v === undefined || v === '') return '—';
  return `¥${Number(v).toFixed(0)}`;
}

function fmtPct(v) {
  if (v === null || v === undefined || v === '') return '—';
  return `${Number(v).toFixed(0)}%`;
}

function diffText(cur, prev) {
  if (prev === null || prev === undefined || cur === null || cur === undefined) return '';
  const d = Number(cur) - Number(prev);
  if (!Number.isFinite(d) || d === 0) return '（持平）';
  const sign = d > 0 ? '↑' : '↓';
  const pct = prev ? Math.abs((d / Number(prev)) * 100).toFixed(1) : '—';
  return `（${sign}${pct}%）`;
}

// 构建采集播报 markdown（供测试直接调用）
export function buildScrapeReportContent({ hotelName, date, record, prevRecord, monitor, dailyAdviceLine }) {
  const lines = [];
  lines.push(`**📊 ${hotelName} 采集播报**`);
  lines.push(`🕐 ${date}`);
  lines.push('');
  lines.push('**【本店房价】**');
  lines.push(
    `- 最低 ${fmtPrice(record.minPrice)}${diffText(record.minPrice, prevRecord?.minPrice)} ｜ 均价 ${fmtPrice(
      record.avgPrice,
    )} ｜ 最高 ${fmtPrice(record.maxPrice)}`,
  );
  lines.push(`- 售罄率 ${fmtPct(record.soldOutRate)}${diffText(record.soldOutRate, prevRecord?.soldOutRate)}`);

  // 库存概览
  const rooms = Array.isArray(record.rooms) ? record.rooms : [];
  if (rooms.length) {
    const tight = rooms.filter((r) => r.status === '紧张' || r.status === '售罄');
    if (tight.length) {
      lines.push(
        `- 紧张房型：${tight
          .slice(0, 5)
          .map((r) => `${r.name}(${r.status}${r.stock != null ? `/${r.stock}间` : ''})`)
          .join('、')}`,
      );
    }
  }

  // 竞对比较
  const competitors = (monitor?.competitorHotels || []).filter((c) => c && c.hotelId);
  const nearby = Array.isArray(record.nearby) ? record.nearby : [];
  const withPrice = nearby.filter((n) => n.minPrice != null && Number(n.minPrice) > 0);
  if (withPrice.length) {
    lines.push('');
    lines.push('**【竞对比较】**');
    const sorted = [...withPrice].sort((a, b) => Number(a.minPrice) - Number(b.minPrice));
    const myPrice = Number(record.minPrice) || 0;
    for (const n of sorted.slice(0, 5)) {
      const gap = myPrice ? ((myPrice - Number(n.minPrice)) / Number(n.minPrice)) * 100 : 0;
      const rel = gap > 3 ? `高 ${gap.toFixed(0)}%` : gap < -3 ? `低 ${Math.abs(gap).toFixed(0)}%` : '基本持平';
      lines.push(`- ${n.name || '竞对'}：${fmtPrice(n.minPrice)}（本店${rel}）`);
    }
    if (myPrice && sorted.length) {
      const avgComp = sorted.reduce((s, n) => s + Number(n.minPrice), 0) / sorted.length;
      const diff = ((myPrice - avgComp) / avgComp) * 100;
      lines.push(
        `- 小结：本店最低价${diff > 3 ? `高于` : diff < -3 ? `低于` : `接近`}竞圈均价 ${Math.abs(diff).toFixed(0)}%`,
      );
    }
  } else if (competitors.length) {
    lines.push('');
    lines.push('**【竞对比较】**');
    lines.push('- 本轮竞对价格暂未采集到，稍后补采后更新');
  }

  // 尾附 AI 建议推荐
  if (dailyAdviceLine) {
    lines.push('');
    lines.push('---');
    lines.push(`🤖 ${dailyAdviceLine}`);
  } else {
    lines.push('');
    lines.push('---');
    lines.push('🤖 需要 AI 定价建议？回复「建议」即可生成');
  }

  return lines.join('\n');
}

// 播报主入口：每次采集落库后 fire-and-forget 调用
export async function fireScrapeReport(userId, hotelId, deps = defaultDeps()) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };

    const mode = user.scrapeNotifyMode || 'every';

    // 只看日报 / 仅告警：不在此处播报
    if (mode === 'alerts_only') return { skipped: 'alerts_only' };
    if (mode === 'daily') {
      // 仅当已过北京时间 14:00 且当天未推日报时，由日报链路处理
      return { skipped: 'daily_mode' };
    }

    // mode === 'every'：每次采集都播报
    const channel = await resolveReportChannel(user, hotelId, deps);
    if (!channel) return { skipped: 'no_channel' };

    const cur = await deps.findRecord(
      (await ScrapeRecord.findOne({ userId, hotelId }).sort({ scrapedAt: -1 }).select('_id').lean())?._id,
    );
    if (!cur) return { skipped: 'no_record' };

    const prev = await deps.findPrevRecord(userId, hotelId, cur.scrapedAt);
    const monitor = await deps.findMonitor(userId, hotelId);

    const content = buildScrapeReportContent({
      hotelName: cur.hotelName || monitor?.hotelName || '门店',
      date: dayjs(cur.scrapedAt).format('YYYY-MM-DD HH:mm'),
      record: cur,
      prevRecord: prev,
      monitor,
      dailyAdviceLine: null,
    });

    let ok = false;
    if (channel.kind === 'binding') {
      const r = await deps.sendMarkdown(channel.key, content);
      ok = r?.success !== false;
    } else {
      const r = await deps.sendText(channel.key, content, channel.mobileList || []);
      ok = r?.success !== false;
    }

    await deps.logOp({
      userId,
      action: 'scrape_report.push',
      target: `${userId}:${hotelId}`,
      result: ok ? 'success' : 'fail',
      detail: { mode, channelKind: channel.kind, hotelId },
    });

    return { success: ok, channelKind: channel.kind };
  } catch (e) {
    console.error('[scrapeReport]', e.message);
    return { error: e.message };
  }
}

export default { fireScrapeReport, buildScrapeReportContent, resolveReportChannel, SCRAPE_NOTIFY_MODES };
