// 采集播报服务：每次采集完成后向用户推送「数据加工报告」
// 与告警通知线（Alert/webhook text）严格区分：播报不走 Alert 集合、不做同日去重
import dayjs from 'dayjs';
import User from '../models/User.mjs';
import AibotBinding from '../models/AibotBinding.mjs';
import AibotBot from '../models/AibotBot.mjs';
import OperationLog from '../models/OperationLog.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import * as notifyChannels from './notifyChannels.mjs';
import MonitorList from '../models/MonitorList.mjs';
import { sendWecomBotMarkdown, frontendUrl } from './wecomBotService.mjs';
import { renderForChannel, formatForAibot } from './wecomFormat.mjs';

// 播报频率三档
export const SCRAPE_NOTIFY_MODES = ['every', 'daily', 'alerts_only'];

// 可注入依赖（便于单测）
function defaultDeps() {
  return {
    findUser: async (userId) => User.findById(userId).lean(),
    // 企微通道暂停开关（2026-11-05 拍板）：生产默认实现读后台配置；停用→群播报通道全部停发
    isChannelEnabled: (code) => notifyChannels.isChannelEnabled(code),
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
    // aibot 长连接主动推送：走连接池 sendMessage（连接不在/已死时返回 ok:false，不抛异常）
    // 出站前过 formatForAibot:长连接 markdown 渲染弱,去掉 **加粗**/--- 分割线/列表符,防错乱
    sendViaAibot: async (botId, chatid, content) => {
      const { sendAibotMarkdown } = await import('../aibot/outbound.mjs');
      return sendAibotMarkdown({ botId, chatid }, { content: formatForAibot(content) });
    },
    // G3 修正：botRef 存的是 Mongo _id，而连接键/桥需要原始 botId（企微凭证）——由 botRef 反查
    resolveRawBotId: async (binding) => {
      const { default: AibotBot } = await import('../models/AibotBot.mjs');
      const id = binding?.bot?._id || binding?.botRef;
      if (!id) return null;
      const bot = await AibotBot.findById(id).select('botId').lean();
      return bot?.botId || null;
    },
    // 单聊腿：active 配对身份（botId 或 appId 为凭据，供出站定位）
    findActiveIdentity: async (userId) => {
      const { findActiveUserIdentity } = await import('./userNotificationDispatch.mjs');
      const identity = await findActiveUserIdentity(userId);
      if (!identity) return null;
      return identity;
    },
    sendAibotUserMsg: async (target, payload) => {
      // 三线统一接线：单源分发器按 target 平台形态自动选卡片/text + 方言降级
      const { sendRichByTarget } = await import('./userNotificationDispatch.mjs');
      return sendRichByTarget(target, payload);
    },
    // aibot 失败时回落 webhook：查同绑定的 webhookKey
    findBindingWebhookKey: async (userId, hotelId) => {
      const b = await AibotBinding.findOne({ userId, hotelId, status: 'active' })
        .select('+webhookKey')
        .lean();
      return b?.webhookKey || null;
    },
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

// 解析可用推送通道（方案C）：长连接优先 → 群绑定 webhook 回落
// aibot 长连接可被回复（用户能 @机器人 追问）；webhook 消息无法被回复，仅作回落。
// deps 允许部分注入：与 defaultDeps 合并，调用方不必重复声明不需要改写的依赖。
// （此前 aiDailyReportService 把缺 findActiveBindingByHotel 的 deps 整个传入 →
//   TypeError 刷屏；合并后部分注入安全。）
export async function resolveReportChannel(user, hotelId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  // 企微通道暂停开关（2026-11-05 拍板）：后台关闭 wecom_webhook → 群播报通道全部停发；
  // deps 未注入时视为启用（降级兼容，与 alertService 同口径）。
  let channelGateOk = true;
  if (typeof d.isChannelEnabled === 'function') {
    try { channelGateOk = (await d.isChannelEnabled('wecom_webhook')) === true; } catch { channelGateOk = true; }
  }
  if (!channelGateOk) return null;
  // 通道1（优先）：群绑定且绑定了长连接机器人（有 chatid 可主动推+可被回复）
  const binding = await d.findActiveBindingByHotel(user._id, hotelId);
  if (binding && binding.chatid) {
    // 连接键必须是原始 botId（企微凭证）；binding.botRef 存 Mongo _id，不能直接当连接键（G3）
    // binding.bot 已 populate 时直接取 bot.botId；否则由 botRef 反查（部分注入 deps 时兜底）。
    const rawBotId = binding.bot?.botId
      || (typeof d.resolveRawBotId === 'function' ? await d.resolveRawBotId(binding) : null)
      || null;
    return {
      kind: 'aibot',
      botId: rawBotId,
      chatid: binding.chatid,
      botName: binding.bot?.name || '',
      hotelName: binding.hotelName || '',
    };
  }
  // 通道2（回落）：群绑定 webhook（无法被回复，文案引导用户在群里 @机器人）
  if (binding && binding.webhookKey) {
    return {
      kind: 'binding',
      key: binding.webhookKey,
      botName: binding.bot?.name || '',
      hotelName: binding.hotelName || '',
    };
  }
  // 用户级群机器人通道（通道3）已随告警策略重构下线：
  // User 不再存 wecomBotKey/wecomMentionMobile，群通知一律走门店绑定 webhook。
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

// 构建采集播报正文：结构化行 → 按通道方言渲染
// viaChannel: 'aibot'(长连接,无 ** 加粗、— 分割线、· 列表) | 'webhook'(markdown 全支持)
export function buildScrapeReportContent({ hotelName, date, record, prevRecord, monitor, dailyAdviceLine, viaChannel }) {
  const ch = viaChannel || 'webhook';
  const mainSections = [];

  // —— 本店房价 ——
  const priceLines = [
    `- 最低 ${fmtPrice(record.minPrice)}${diffText(record.minPrice, prevRecord?.minPrice)} ｜ 均价 ${fmtPrice(
      record.avgPrice,
    )} ｜ 最高 ${fmtPrice(record.maxPrice)}`,
    `- 售罄率 ${fmtPct(record.soldOutRate)}${diffText(record.soldOutRate, prevRecord?.soldOutRate)}`,
  ];

  // 库存概览
  const rooms = Array.isArray(record.rooms) ? record.rooms : [];
  if (rooms.length) {
    const tight = rooms.filter((r) => r.status === '紧张' || r.status === '售罄');
    if (tight.length) {
      priceLines.push(
        `- 紧张房型：${tight
          .slice(0, 5)
          .map((r) => `${r.name}(${r.status}${r.stock != null ? `/${r.stock}间` : ''})`)
          .join('、')}`,
      );
    }
  }
  mainSections.push({ title: '本店房价', lines: priceLines });

  // —— 竞对比较 ——
  const competitors = (monitor?.competitorHotels || []).filter((c) => c && c.hotelId);
  const nearby = Array.isArray(record.nearby) ? record.nearby : [];
  const withPrice = nearby.filter((n) => n.minPrice != null && Number(n.minPrice) > 0);
  if (withPrice.length) {
    const compLines = [];
    const sorted = [...withPrice].sort((a, b) => Number(a.minPrice) - Number(b.minPrice));
    const myPrice = Number(record.minPrice) || 0;
    for (const n of sorted.slice(0, 5)) {
      const gap = myPrice ? Math.round(myPrice - Number(n.minPrice)) : null;
      const rel = gap == null ? '' : gap > 0 ? `，比我们贵 ¥${gap}` : gap < 0 ? `，比我们便宜 ¥${Math.abs(gap)}` : '，价格一样';
      compLines.push(`- ${n.name || '对手'}：${fmtPrice(n.minPrice)}${rel}`);
    }
    if (myPrice && sorted.length) {
      const avgComp = Math.round(sorted.reduce((s, n) => s + Number(n.minPrice), 0) / sorted.length);
      const diff = Math.round(myPrice) - avgComp;
      compLines.push(
        diff > 0
          ? `- 小结：我们比对手平均水平贵 ¥${diff}，客人容易比价流失`
          : diff < 0
            ? `- 小结：我们比对手平均水平便宜 ¥${Math.abs(diff)}，价格有竞争力`
            : `- 小结：我们和对手平均水平持平`,
      );
    }
    mainSections.push({ title: '竞对比较', lines: compLines });
  } else if (competitors.length) {
    mainSections.push({ title: '竞对比较', lines: ['- 本轮竞对价格暂未采集到，稍后补采后更新'] });
  }

  // —— 尾部 AI 引导(按通道分方言) ——
  let tail = null;
  if (dailyAdviceLine) {
    tail = [`🤖 ${dailyAdviceLine}`];
  } else if (ch === 'aibot') {
    tail = ['🤖 需要 AI 定价建议？直接回复「建议」即可生成'];
  } else if (ch === 'webhook') {
    tail = ['🤖 需要 AI 定价建议？在群里 @机器人 发送：建议', `📱 手机端查看：${frontendUrl('/decision')}`];
  } else {
    tail = ['🤖 需要 AI 定价建议？回复「建议」即可生成'];
  }

  return renderForChannel({
    main: `📊 ${hotelName} 采集播报`,
    meta: [`🕐 ${date}`],
    sections: mainSections,
    tail,
    channel: ch,
  });
}

// 播报主入口：每次采集落库后 fire-and-forget 调用
// recordId（可选）：调用方（executeCompetitorJob/executeMainJob）已持有本次落库记录，
// 传入可避免同秒并发时取错记录；不传则取全局最新（兼容旧调用）。
export async function fireScrapeReport(userId, hotelId, deps = defaultDeps(), recordId = null) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };

    const mode = user.scrapeNotifyMode || 'every';

    // 区级汇总日报（单聊）：每次主采后 fire-and-forget；服务内部自门控
    // （14:00 + 当日一次 + 非 alerts_only + 有 active 身份）。
    // 位置必须在任何 return { skipped } 之前，否则无群门店收不到日报。
    if (mode !== 'alerts_only') {
      import('./aiDailyReportService.mjs')
        .then((m) => m.generateUserDigest(userId))
        .catch(() => {});
    }

    const channel = await resolveReportChannel(user, hotelId, deps);
    // 双平台并存：取全部已配对身份（企微 + 飞书各推一份）
    const identitiesRaw = typeof deps.findActiveIdentities === 'function'
      ? ((await deps.findActiveIdentities(userId)) || [])
      : [(typeof deps.findActiveIdentity === 'function' ? await deps.findActiveIdentity(userId) : null)].filter(Boolean);
    const identities = identitiesRaw.filter((id) => (id?.botId && id?.wecomUserid) || (id?.appId && id?.openId));
    // 单聊腿推送条件：仅 every（每采推）；daily 由区级日报 digest 承担；alerts_only 不推。
    // 群腿（channel）不再受个人频率开关限制 —— 群是团队共享面板，有绑定即每次推。
    const wantSingle = Boolean(identities.length && mode === 'every');
    if (!channel && !wantSingle) return { skipped: 'no_channel' };

    // 优先用调用方传入的 recordId（本次落库记录），避免同秒并发取错
    const cur = recordId
      ? await deps.findRecord(recordId)
      : await deps.findRecord(
          (await ScrapeRecord.findOne({ userId, hotelId }).sort({ scrapedAt: -1 }).select('_id').lean())?._id,
        );
    if (!cur) return { skipped: 'no_record' };

    const prev = await deps.findPrevRecord(userId, hotelId, cur.scrapedAt);
    const monitor = await deps.findMonitor(userId, hotelId);

    // 通道分支（方案C）：aibot 长连接优先（可被回复）；webhook 回落（不可被回复，文案引导）
    let ok = false;
    let sendError = null;
    if (channel) {
      if (channel.kind === 'aibot') {
        const content = buildScrapeReportContent({
          hotelName: channel.hotelName || cur.hotelName || '门店',
          date: dayjs(cur.scrapedAt).format('YYYY-MM-DD HH:mm'),
          record: cur,
          prevRecord: prev,
          monitor,
          dailyAdviceLine: null,
          viaChannel: 'aibot',
        });
        const r = await deps.sendViaAibot(channel.botId, channel.chatid, content);
        ok = r?.ok === true;
        if (!ok) sendError = r?.error || 'aibot 推送失败';
        // aibot 失败时回落 webhook（如有）
        if (!ok && channel.hotelName !== undefined) {
          const wbKey = await deps.findBindingWebhookKey(userId, hotelId);
          if (wbKey) {
            const fbContent = buildScrapeReportContent({
              hotelName: channel.hotelName || cur.hotelName || '门店',
              date: dayjs(cur.scrapedAt).format('YYYY-MM-DD HH:mm'),
              record: cur,
              prevRecord: prev,
              monitor,
              dailyAdviceLine: null,
              viaChannel: 'webhook',
            });
            const fr = await deps.sendMarkdown(wbKey, fbContent);
            ok = fr?.success !== false;
            if (!ok) sendError = fr?.error || sendError;
          }
        }
      } else if (channel.kind === 'binding') {
        const content = buildScrapeReportContent({
          hotelName: channel.hotelName || cur.hotelName || '门店',
          date: dayjs(cur.scrapedAt).format('YYYY-MM-DD HH:mm'),
          record: cur,
          prevRecord: prev,
          monitor,
          dailyAdviceLine: null,
          viaChannel: 'webhook',
        });
        const r = await deps.sendMarkdown(channel.key, content);
        ok = r?.success !== false;
        if (!ok) sendError = r?.error || 'webhook 推送失败';
      }
    }

    // 单聊腿：与群腿同源文案，仅 every 模式且已配对时推送（双平台各一份）
    if (wantSingle) {
      const singleContent = buildScrapeReportContent({
        hotelName: cur.hotelName || monitor?.hotelName || '门店',
        date: dayjs(cur.scrapedAt).format('YYYY-MM-DD HH:mm'),
        record: cur,
        prevRecord: prev,
        monitor,
        dailyAdviceLine: null,
        viaChannel: 'aibot',
      });
      for (const id of identities) {
        const isFeishu = !!(id.appId && id.openId);
        const target = isFeishu
          ? { appId: id.appId, openId: id.openId }
          : { botId: id.botId, userid: id.wecomUserid };
        try {
          const sr = await deps.sendAibotUserMsg(target, { content: singleContent });
          if (sr?.ok === true) ok = true;
          else if (!ok) sendError = sr?.error || sendError;
        } catch (err) {
          if (!ok) sendError = err?.message || sendError;
        }
      }
    }

    await deps.logOp({
      userId,
      action: 'scrape_report.push',
      target: `${userId}:${hotelId}`,
      result: ok ? 'success' : 'fail',
      detail: { mode, channelKind: channel?.kind || 'single_only', hotelId, ...(sendError ? { error: sendError } : {}) },
    });

    return { success: ok, channelKind: channel?.kind || 'single_only', ...(sendError ? { error: sendError } : {}) };
  } catch (e) {
    console.error('[scrapeReport]', e.message);
    return { error: e.message };
  }
}

export default { fireScrapeReport, buildScrapeReportContent, resolveReportChannel, SCRAPE_NOTIFY_MODES };
