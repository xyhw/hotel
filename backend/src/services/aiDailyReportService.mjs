// AI 日报服务：每天下午 2 点后首次采集触发，每天每店最多一次
// 复用 aiAdvice 的 buildDetailForHotel/analyzeAdvice 与 LLM 增强链路
import dayjs from 'dayjs';
import OperationLog from '../models/OperationLog.mjs';
import User from '../models/User.mjs';
import MonitorList from '../models/MonitorList.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import { resolveReportChannel, shanghaiHour, shanghaiDayStart } from './scrapeReportService.mjs';
import { sendWecomBotMarkdown } from './wecomBotService.mjs';
import { renderForChannel, formatForAibot } from './wecomFormat.mjs';

function defaultDeps() {
  return {
    findUser: async (userId) => User.findById(userId).lean(),
    // B2.3 套餐门控：aiDailyReportEnabled 短路读档位（可 stub 注入，保持轻量测试模式）
    getEntitlements: async (user) => {
      const { getUserEntitlements } = await import('./entitlements.mjs');
      return getUserEntitlements(user);
    },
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

    // B2 套餐门控：aiDailyReportEnabled=false（免费档）不推 AI 定价日报。
    // 过期付费档按 free 结算（无日报），与全站判定口径一致；经 deps 注入保持轻量 stub 测试模式。
    const planDef = await deps.getEntitlements(user);
    if (planDef?.aiDailyReportEnabled !== true) return { skipped: 'plan_disabled' };

    // 门控：北京时间 08:00 之后（日报发送时点改为每日上午 8 点，见 scheduler 的 0 8 * * * 定时任务）
    const hour = shanghaiHour(deps.now());
    if (hour < 8) return { skipped: 'before_8' };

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
      // planDef 已在入口通过 getUserEntitlements 取得（含过期档按 free 结算），
      // stockFieldVisible / aiDailyReportEnabled 等字段口径与 /api/auth/me entitlements 一致。
      detail = await aiAdvice.buildDetailForHotel(user, hotelId, planDef, {});
      advice = aiAdvice.analyzeAdvice(detail, {});
    } catch (e) {
      console.error('[dailyReport] advice gen failed:', e.message);
    }

    const monitor = await deps.findMonitor(userId, hotelId);
    // 通道方言:aibot 用长连接方言(无 ** 加粗、— 分割线);webhook/markdown 全支持
    const viaChannel = channel.kind === 'aibot' ? 'aibot' : 'webhook';
    const content = buildDailyReportContent({
      hotelName: detail?.hotelName || monitor?.name || '门店',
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
            hotelName: detail?.hotelName || monitor?.name || '门店',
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
// 门控：北京时间 08:00 后 + 当日一次（userId 维度，__digest__ 哨兵隔离）+ 非 alerts_only + 有 active 配对身份。
export async function generateUserDigest(userId, deps = defaultDeps()) {
  try {
    const user = await deps.findUser(userId);
    if (!user || user.isActive === false) return { skipped: 'no_user' };
    if ((user.scrapeNotifyMode || 'every') === 'alerts_only') return { skipped: 'alerts_only' };

    const identities = typeof deps.findActiveIdentities === 'function'
      ? ((await deps.findActiveIdentities(userId)) || [])
      : [await deps.findActiveIdentity(userId)].filter(Boolean);
    // 双平台并存：向所有已配对平台扇出（企微 + 飞书各一份）
    const usable = identities.filter((id) => (id?.botId && id?.wecomUserid) || (id?.appId && id?.openId));
    if (!usable.length) return { skipped: 'no_identity' };

    const now = deps.now ? deps.now() : new Date();
    const hour = shanghaiHour(now);
    if (hour < 8) return { skipped: 'before_8' };

    const dayStart = shanghaiDayStart(now);
    const pushed = await deps.countTodayPush(String(userId), '__digest__', dayStart);
    if (pushed > 0) return { skipped: 'already_pushed' };

    const monitors = await deps.listMonitors(userId);
    if (!monitors.length) return { skipped: 'no_hotels' };

    const dateLabel = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
    const lines = [`**📊 全门店晨报（${dateLabel}）**`, ''];
    // 异常点名:高售罄率 / 无数据的店单独拉出来,用户一眼看哪里要动手
    // 门店名取 MonitorList.name（模型字段是 name；旧代码读 hotelName 恒 undefined，会显示成门店 id）
    const abnormal = [];
    const wantAttention = [];
    // 给综合 AI 的跨店输入（2026-10-19）
    const hotelBriefs = [];
    const dirText = { up: '提价', down: '降价', hold: '稳住', hold_or_up: '守住并伺机提价' };
    for (const m of monitors) {
      const hotelLabel = m.name || m.hotelId;
      const rec = await deps.findLatestRecord(m.hotelId);
      if (!rec) {
        lines.push(`- ${hotelLabel}：今日暂无采集数据`);
        abnormal.push(`${hotelLabel}（无采集数据）`);
        continue;
      }
      const price = rec.minPrice ?? rec.price ?? null;
      const rate = typeof rec.soldOutRate === 'number'
        ? `${Math.round(rec.soldOutRate)}%`
        : '—';
      // 决策摘要（2026-10-19）：每店一行给「方向 + 依据」，老板一屏知道今天动哪家
      const pa = rec.pointAdvice || null;
      const dir = pa?.actionData?.direction || null;
      const actionText = String(pa?.action || '').trim();
      let adviceLine = '';
      if (dir && dirText[dir]) {
        // 摘要取值优先级：① summary 短句（更概括，适合晨报一屏）
        // ② action 里含金额的分句（老板要看到具体数字）③ action 首句截断
        const summaryText = String(pa?.summary || '').trim();
        const segs = actionText.split('。').filter(Boolean);
        let brief = '';
        if (summaryText && summaryText.length <= 46) {
          brief = summaryText;
        } else {
          const priceSeg = segs.find(s => /[¥\d]/.test(s) && s.length <= 56);
          if (priceSeg) brief = priceSeg;
          else if (summaryText) brief = summaryText.slice(0, 44) + '…';
          else if (segs[0]) brief = segs[0].slice(0, 42) + '…';
        }
        adviceLine = ` → **${dirText[dir]}**${brief ? `：${brief}` : ''}`;
        if (dir === 'up' || dir === 'down') wantAttention.push(`${hotelLabel}（${dirText[dir]}）`);
        hotelBriefs.push({
          hotelId: m.hotelId,
          hotelName: hotelLabel,
          price,
          soldOutRate: typeof rec.soldOutRate === 'number' ? rec.soldOutRate : null,
          direction: dir,
          summary: String(pa?.summary || '').trim(),
          action: actionText,
          reasonSignals: Array.isArray(pa?.actionData?.reasonSignals) ? pa.actionData.reasonSignals : [],
        });
      } else {
        adviceLine = ' → 建议待生成（回「建议」看详情）';
      }
      lines.push(`- ${hotelLabel}：最低价 ${price == null ? '—' : `¥${price}`}｜售罄 ${rate}${adviceLine}`);
      if (typeof rec.soldOutRate === 'number' && rec.soldOutRate >= 50) {
        abnormal.push(`${hotelLabel}（售罄率 ${Math.round(rec.soldOutRate)}%）`);
      }
    }
    // 综合建议（2026-10-19）：跨店判断交给一次 LLM（不是每店一次）；失败/编造数字自动回退规则版
    // 超时槛 60s：实测免费中转时长双峰分布（约 45% 在 10s 内，约 35% 在 40-55s）。
    // 晨报是后台推送（8:00 cron，用户不在等屏幕），宁可多等几秒也要拿到真正的跨店判断；
    // 60s 覆盖 94% 的正常响应。超时则走规则版（结果完全相同于旧版）。
    const DIGEST_LLM_TIMEOUT_MS = 60000;
    let overviewBlock = null;
    let digestTimer = null;
    try {
      const { buildDigestOverview } = await import('./digestAdvisor.mjs');
      const digestPromise = buildDigestOverview(hotelBriefs, deps.digestCallLlm ? { callLlm: deps.digestCallLlm } : {});
      const timeoutPromise = new Promise((resolve) => {
        digestTimer = setTimeout(() => resolve({ overview: '', used: false, timedOut: true }), DIGEST_LLM_TIMEOUT_MS);
        // 不阻塞进程退出（Node 服务常驻时无影响，测试/脚本里避免悬挂 60s）
        if (typeof digestTimer?.unref === 'function') digestTimer.unref();
      });
      const ov = await Promise.race([digestPromise, timeoutPromise]);
      if (ov?.overview) {
        overviewBlock = { text: ov.overview, used: ov.used };
      }
    } catch (e) {
      console.error('[userDigest] 综合建议生成失败，回落规则版:', e.message);
    } finally {
      // 无论哪条路径先返回，都要清掉定时器（否则进程要等 60s 才退）
      if (digestTimer) clearTimeout(digestTimer);
    }

    if (overviewBlock) {
      // AI 总览已包含优先级判断，不再重复规则版的「今天优先看」清单
      lines.push('', `🎯 今日总览${overviewBlock.used ? '' : '（规则版）'}：${overviewBlock.text}`);
    } else if (wantAttention.length) {
      const which = wantAttention.length === 1 ? '这家' : '这几家';
      lines.push('', `🎯 今天优先看：${wantAttention.join('、')} —— ${which}需要你动手调价`);
    }
    if (abnormal.length) {
      lines.push('', `⚠️ 重点跟进：${abnormal.join('、')} —— 卖得太快或没数据，今天先确认这几家的房量和价格`);
    }
    lines.push('', '💡 这么做：回复门店名或序号逐店下钻，回「建议」看单店调价参考，回「复盘」看建议准不准');

    const digestTitle = `全门店日报（${dateLabel}）`;
    const deliveredChannels = [];
    const failures = [];
    for (const identity of usable) {
      const isFeishu = !!(identity.appId && identity.openId);
      const target = isFeishu
        ? { appId: identity.appId, openId: identity.openId }
        : { botId: identity.botId, userid: identity.wecomUserid };
      try {
        const r = await deps.sendAibotUserMsg(
          target,
          { content: lines.join('\n'), title: digestTitle },
        );
        if (r?.ok === true) deliveredChannels.push(isFeishu ? 'feishu' : 'wecom');
        else failures.push({ platform: isFeishu ? 'feishu' : 'wecom', error: r?.error });
      } catch (err) {
        failures.push({ platform: isFeishu ? 'feishu' : 'wecom', error: err?.message });
      }
    }
    // 一个平台都没送达才算失败；部分送达仍算成功（避免另一个平台拖累）
    if (!deliveredChannels.length) return { error: failures.map((f) => f.error || 'digest 推送失败').join('; ') };

    await deps.logOp({
      userId,
      // action 必须与 countTodayPush 查询的 'ai_daily_report.push' 一致，否则「当日一次」门控永远放行
      // （旧代码写 digest、查 push，8 点后每次采集都会重发全门店日报）。与单店日报靠 __digest__ 哨兵 target 隔离。
      action: 'ai_daily_report.push',
      target: `${userId}:__digest__`,
      result: 'success',
      detail: { hotels: monitors.length },
    });
    return { success: true, hotels: monitors.length, channels: deliveredChannels, ...(failures.length ? { failures } : {}) };
  } catch (e) {
    console.error('[userDigest]', e.message);
    return { error: e.message };
  }
}

export default { generateDailyReport, generateUserDigest, buildDailyReportContent };
