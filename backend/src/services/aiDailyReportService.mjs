// AI 日报服务：每天下午 2 点后首次采集触发，每天每店最多一次
// 复用 aiAdvice 的 buildDetailForHotel/analyzeAdvice 与 LLM 增强链路
import dayjs from 'dayjs';
import OperationLog from '../models/OperationLog.mjs';
import User from '../models/User.mjs';
import MonitorList from '../models/MonitorList.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import { resolveReportChannel, shanghaiHour, shanghaiDayStart } from './scrapeReportService.mjs';
import { sendWecomBotMarkdown, sendWecomBotText } from './wecomBotService.mjs';
import { renderForChannel, formatForAibot } from './wecomFormat.mjs';

function defaultDeps() {
  return {
    findUser: async (userId) => User.findById(userId).lean(),
    findMonitor: async (userId, hotelId) => MonitorList.findOne({ userId, hotelId }).lean(),
    // resolveReportChannel 需要 findActiveBindingByHotel；不提供会刷屏 TypeError。
    // 与 scrapeReportService.defaultDeps 同构，避免两份实现漂移。
    findActiveBindingByHotel: async (userId, hotelId) => {
      const { default: AibotBinding } = await import('../models/AibotBinding.mjs');
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const b = await AibotBinding.findOne({ userId, hotelId, status: { $in: ['active', 'pending'] } })
        .select('+webhookKey')
        .lean();
      if (!b) return null;
      const bot = b.botRef ? await AibotBot.findOne({ _id: b.botRef }).select('+botSecret').lean() : null;
      return { ...b, bot };
    },
    countTodayPush: async (userId, hotelId, dayStart) =>
      OperationLog.countDocuments({
        action: 'ai_daily_report.push',
        target: `${userId}:${hotelId}`,
        createdAt: { $gte: dayStart },
      }),
    logOp: async (doc) => OperationLog.create(doc),
    sendMarkdown: async (key, content) => sendWecomBotMarkdown(key, { content }),
    sendText: async (key, content, mobileList) => sendWecomBotText(key, { content, mentionedMobileList: mobileList }),
    // aibot 长连接主动推送（与采集播报同构；出站前过 formatForAibot 防渲染错乱）
    sendViaAibot: async (botId, chatid, content) => {
      const { sendAibotMarkdown } = await import('../aibot/outbound.mjs');
      return sendAibotMarkdown({ botId, chatid }, { content: formatForAibot(content) });
    },
    // aibot 失败时回落 webhook：查同绑定的 webhookKey
    findBindingWebhookKey: async (userId, hotelId) => {
      const { default: AibotBinding } = await import('../models/AibotBinding.mjs');
      const b = await AibotBinding.findOne({ userId, hotelId, status: 'active' })
        .select('+webhookKey')
        .lean();
      return b?.webhookKey || null;
    },
    now: () => new Date(),
    // 区级汇总 digest：名下全部门店 + 每店最新采集记录 + 单聊身份
    listMonitors: async (userId) => MonitorList.find({ userId }).lean(),
    findLatestRecord: async (hotelId) => ScrapeRecord.findOne({ hotelId }).sort({ scrapedAt: -1 }).lean(),
    findActiveIdentity: async (userId) => {
      const { default: AibotIdentity } = await import('../models/AibotIdentity.mjs');
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const identity = await AibotIdentity.findOne({ userId, status: 'active' })
        .sort({ updatedAt: -1 }).lean();
      if (!identity || !identity.botRef || !identity.wecomUserid) return null;
      const bot = await AibotBot.findById(identity.botRef).select('botId').lean();
      if (!bot) return null;
      return { ...identity, botId: bot.botId };
    },
    sendAibotUserMsg: async (target, payload) => {
      const { sendAibotUserMsg } = await import('../aibot/outbound.mjs');
      return sendAibotUserMsg(target, payload);
    },
  };
}

function fmtPrice(v) {
  if (v === null || v === undefined || v === '') return '—';
  return `¥${Number(v).toFixed(0)}`;
}

// 构建日报正文：结构化行 → 按通道方言渲染（viaChannel: 'aibot' | 'webhook'）
export function buildDailyReportContent({ hotelName, date, detail, advice, viaChannel }) {
  const ch = viaChannel || 'webhook';
  const sections = [];

  if (detail?.today) {
    sections.push({
      title: '今日大盘',
      lines: [
        `- 最低 ${fmtPrice(detail.today.minPrice)} ｜ 均价 ${fmtPrice(detail.today.avgPrice)} ｜ 最高 ${fmtPrice(detail.today.maxPrice)}`,
        `- 售罄率 ${detail.today.soldOutRate != null ? `${Number(detail.today.soldOutRate).toFixed(0)}%` : '—'}`,
      ],
    });
  }

  const core = advice?.core || advice;
  if (core) {
    if (core.verdict || core.conclusion) {
      sections.push({ title: '核心结论', lines: [`- ${core.verdict || core.conclusion}`] });
    }
    const actions = core.actions || core.suggestions || [];
    if (actions.length) {
      sections.push({
        title: '建议动作',
        lines: actions.slice(0, 5).map((a) => `- ${typeof a === 'string' ? a : a.title || a.text || JSON.stringify(a)}`),
      });
    }
    if (core.reason || core.summary) {
      sections.push({ title: '判断依据', lines: [`- ${core.reason || core.summary}`] });
    }
  } else {
    sections.push({ title: null, lines: ['本轮暂无可用的 AI 建议，请稍后重试。'] });
  }

  return renderForChannel({
    main: `📈 ${hotelName} AI 定价日报`,
    meta: [`🕐 ${date}`],
    sections,
    tail: ['🤖 回复「建议」可查看完整明细'],
    channel: ch,
  });
}

// 生成并推送日报；返回结果对象
export async function generateDailyReport(userId, hotelId, deps = defaultDeps()) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };

    // 门控：北京时间 14:00 之后
    const hour = shanghaiHour(deps.now());
    if (hour < 14) return { skipped: 'before_14' };

    // 门控：当天该店未推过
    const dayStart = shanghaiDayStart(deps.now());
    const pushed = await deps.countTodayPush(userId, hotelId, dayStart);
    if (pushed > 0) return { skipped: 'already_pushed_today' };

    // 先解析通道，无通道不白跑 LLM
    const channel = await resolveReportChannel(user, hotelId, deps);
    if (!channel) return { skipped: 'no_channel' };

    // 生成 AI 建议（复用 aiAdvice 链路）
    let detail = null;
    let advice = null;
    try {
      const aiAdvice = await import('../routes/aiAdvice.mjs');
      const { getPlanDefinitionsMap } = await import('./entitlements.mjs');
      const planDef = getPlanDefinitionsMap()[user.plan] || getPlanDefinitionsMap().free;
      detail = await aiAdvice.buildDetailForHotel(user, hotelId, planDef, {});
      advice = aiAdvice.analyzeAdvice(detail, {});
    } catch (e) {
      console.error('[dailyReport] advice gen failed:', e.message);
    }

    const monitor = await deps.findMonitor(userId, hotelId);
    // 通道方言:aibot 用长连接方言(无 ** 加粗、— 分割线);webhook/markdown 全支持
    const viaChannel = channel.kind === 'aibot' ? 'aibot' : 'webhook';
    const content = buildDailyReportContent({
      hotelName: detail?.hotelName || monitor?.hotelName || '门店',
      date: dayjs(deps.now()).format('YYYY-MM-DD HH:mm'),
      detail,
      advice,
      viaChannel,
    });

    // 通道分支（方案C）：aibot 长连接优先；webhook 回落
    let ok = false;
    let sendError = null;
    if (channel.kind === 'aibot') {
      const r = await deps.sendViaAibot(channel.botId, channel.chatid, content);
      ok = r?.ok === true;
      if (!ok) {
        sendError = r?.error || 'aibot 推送失败';
        // aibot 失败时回落 webhook（如有）
        const wbKey = await deps.findBindingWebhookKey(userId, hotelId);
        if (wbKey) {
          // 回落 webhook:改用 webhook 方言重渲染(**加粗 + --- 分割线)
          const fbContent = buildDailyReportContent({
            hotelName: detail?.hotelName || monitor?.hotelName || '门店',
            date: dayjs(deps.now()).format('YYYY-MM-DD HH:mm'),
            detail,
            advice,
            viaChannel: 'webhook',
          });
          const fr = await deps.sendMarkdown(wbKey, fbContent);
          ok = fr?.success !== false;
          if (!ok) sendError = fr?.error || sendError;
        }
      }
    } else if (channel.kind === 'binding') {
      const r = await deps.sendMarkdown(channel.key, content);
      ok = r?.success !== false;
      if (!ok) sendError = r?.error || 'webhook 推送失败';
    } else {
      const r = await deps.sendText(channel.key, content, channel.mobileList || []);
      ok = r?.success !== false;
      if (!ok) sendError = r?.error || '推送失败';
    }

    await deps.logOp({
      userId,
      action: 'ai_daily_report.push',
      target: `${userId}:${hotelId}`,
      result: ok ? 'success' : 'fail',
      detail: { channelKind: channel.kind, hotelId, ...(sendError ? { error: sendError } : {}) },
    });

    return { success: ok, channelKind: channel.kind, ...(sendError ? { error: sendError } : {}) };
  } catch (e) {
    console.error('[dailyReport]', e.message);
    return { error: e.message };
  }
}

// 区级汇总日报（单聊）：名下全店一行一店，纯数据渲染不调 LLM。
// 门控：北京时间 14:00 后 + 当日一次（userId 维度，__digest__ 哨兵隔离）+ 非 alerts_only + 有 active 配对身份。
export async function generateUserDigest(userId, deps = defaultDeps()) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };
    if ((user.scrapeNotifyMode || 'every') === 'alerts_only') return { skipped: 'alerts_only' };

    const identity = await deps.findActiveIdentity(userId);
    if (!identity) return { skipped: 'no_identity' };

    const now = deps.now ? deps.now() : new Date();
    const hour = shanghaiHour(now);
    if (hour < 14) return { skipped: 'before_1400' };

    const dayStart = shanghaiDayStart(now);
    const pushed = await deps.countTodayPush(String(userId), '__digest__', dayStart);
    if (pushed > 0) return { skipped: 'already_pushed' };

    const monitors = await deps.listMonitors(userId);
    if (!monitors.length) return { skipped: 'no_hotels' };

    const dateLabel = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
    const lines = [`**📊 全门店日报（${dateLabel}）**`, ''];
    // 异常点名:高售罄率 / 无数据的店单独拉出来,用户一眼看哪里要动手
    const abnormal = [];
    for (const m of monitors) {
      const rec = await deps.findLatestRecord(m.hotelId);
      if (!rec) {
        lines.push(`- ${m.hotelName || m.hotelId}：今日暂无采集数据`);
        abnormal.push(`${m.hotelName || m.hotelId}（无采集数据）`);
        continue;
      }
      const price = rec.minPrice ?? rec.price ?? null;
      const rate = typeof rec.soldOutRate === 'number'
        ? `${Math.round(rec.soldOutRate)}%`
        : '—';
      lines.push(`- ${m.hotelName || m.hotelId}：最低价 ${price == null ? '—' : `¥${price}`}｜售罄 ${rate}`);
      if (typeof rec.soldOutRate === 'number' && rec.soldOutRate >= 50) {
        abnormal.push(`${m.hotelName || m.hotelId}（售罄率 ${Math.round(rec.soldOutRate)}%）`);
      }
    }
    if (abnormal.length) {
      lines.push('', `⚠️ 重点跟进：${abnormal.join('、')} —— 卖得太快或没数据，今天先确认这几家的房量和价格`);
    }
    lines.push('', '💡 这么做：回复「全部门店」逐店下钻，或回「建议」看 AI 调价参考');

    const r = await deps.sendAibotUserMsg(
      { botId: identity.botId, userid: identity.wecomUserid },
      { content: lines.join('\n') },
    );
    if (r?.ok !== true) return { error: r?.error || 'digest 推送失败' };

    await deps.logOp({
      userId,
      action: 'ai_daily_report.digest',
      target: `${userId}:__digest__`,
      result: 'success',
      detail: { hotels: monitors.length },
    });
    return { success: true, hotels: monitors.length };
  } catch (e) {
    console.error('[userDigest]', e.message);
    return { error: e.message };
  }
}

export default { generateDailyReport, generateUserDigest, buildDailyReportContent };
