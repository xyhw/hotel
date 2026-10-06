// src/aibot/commandRouter.mjs
// 群消息命令路由:解析「@机器人 <指令>」→ 查依赖 → 生成回复。
// 纯函数核心(handleAibotCommand + 注入 deps),守护进程负责接线与发送,
// 这里只决定「回什么」,不做 IO 细节 —— 可单测、可复用。

import { isBindingCodeValid, normalizeBindingCode, hashBindingCode } from './bindingCode.mjs';
import { buildAliasMap, renderHelpText, renderUnknownText } from './catalog.mjs';
import { relTime, table, truncateLines } from './replyFormat.mjs';

export const HANDLER_NO_REPLY = Symbol('NO_REPLY');

// 路由实际处理的意图白名单(独立声明,不从 catalog 推导 —— 如此
// aibotCatalog.test.mjs 才能真正检出「文案声明了但路由没实现」的漂移)。
// 新增指令时必须同步:本集合 + 下方 switch + catalog.INTENTS。
export const HANDLED_INTENT_KEYS = new Set([
  'overview',
  'price',
  'future',
  'stock',
  'competitor',
  'alerts',
  'advice',
  'myhotels',
  'all_hotels',
  'chat_hotels',
  'switch',
  'notify_every',
  'notify_daily',
  'notify_off',
  'alert_setting',
  'bind',
  'unbind',
  'help',
]);

// ---- 文本解析 ----

// 剥离 @机器人 前缀;非 @ 开头返回 null(单聊/闲聊不处理)
// 容忍:空格分隔、无空格、中英文冒号/逗号分隔
// 注:@ 后逐个 token 无法区分“机器人名”与“指令”(企微只给 aibotid 不给名字),
// 故遇到无边界的粘连写法(@助手价格)仍按无法解析处理,避免误拆。
export function extractMentionText(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = s.match(/^@[^\s:：,，]+[\s:：,，]+(.*)$/s);
  if (!m) return null;
  const rest = m[1].trim();
  return rest || null;
}

// 指令识别(首词匹配,带同义词)
export const COMMAND_ALIASES = buildAliasMap();

// 从任意文本中抽取绑定口令(容忍用户在群里随手写法)
// 支持: HR-ABC123 / hr-abc123 / HR ABC123 / 前带冒号或无关说明 / 裸 6 位口令
// 约束: 口令必须独立成词(前后不是字母数字),因此 “ABC123XYZ” 仍视为非法
function extractCodeLoose(text) {
  const s = String(text || '');
  // 1. 显式 HR 前缀(允许 - _ 空格 分隔),后接 6 位字母数字且必须独立成词
  const prefixed = s.match(/HR[-_\s]?([A-Za-z0-9]{6})(?![A-Za-z0-9])/i);
  if (prefixed) return `HR-${prefixed[1].toUpperCase()}`;
  // 2. 独立成词的 6 位字母数字(用户漏打或漏抄 HR- 前缀)
  const bare = s.match(/(?:^|[^A-Za-z0-9])([A-Za-z0-9]{6})(?![A-Za-z0-9])/);
  if (bare) return `HR-${bare[1].toUpperCase()}`;
  return null;
}

// 槽位:未来天数("未来7天"/"未来 5 天");上限 7 天,与前端展示范围一致
function extractDays(text) {
  const m = String(text || '').match(/未来\s*(\d{1,2})\s*天/);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(n, 7);
}

// 槽位:门店序号。只收 1-9:
//  1) 显式序数「第 3 家 / 第2个」
//  2) 独立数字 token(前后必须是分隔符或边界)
// 严格限制范围是为了不把价格数字(如 388)误读成门店序号。
function extractIndex(text) {
  const s = String(text || '');
  const ordinal = s.match(/第\s*([1-9])\s*(?:家|个|店|间)?/);
  if (ordinal) return Number(ordinal[1]);
  const bare = s.match(/(?:^|[\s:：,，])([1-9])(?!\d)/);
  if (bare) return Number(bare[1]);
  return undefined;
}

// 意图识别:精确首词优先 → 长别名包含匹配 → 未命中给 null
// 设计取舍:
//  • 只要精确命中就立刻返回,避免口语句式干扰既有严格语义
//  • 包含匹配取「最长别名」,否则「竞对价格」会被更短的「价格」抢走
//  • 长度 <2 的别名不参与包含匹配(单字「选」「看」藏在句子里极易误判)
function matchIntent(text) {
  const head = String(text || '').split(/[\s:：,，]+/)[0];
  const exact = COMMAND_ALIASES.get(head);
  if (exact) return exact;

  let best = null;
  let bestLen = 0;
  for (const [alias, key] of COMMAND_ALIASES) {
    if (alias.length < 2) continue;
    if (/[?？!！。.]$/.test(alias)) continue; // 带标点的别名只用于精确匹配
    if (!text.includes(alias)) continue;
    if (alias.length > bestLen) {
      best = key;
      bestLen = alias.length;
    }
  }
  return best;
}

// 语义意图解析:把「用户怎么说」翻译成「系统怎么做」
// 返回 { intent, code?, slots } —— slots 内含 index(门店序号)/days(未来天数)
export function parseIntent(input) {
  const text = String(input || '').trim();
  const slots = {};
  if (!text) return { intent: 'unknown', slots };

  // ---- 绑定指令容错解析(优先级最高:口令可能包含任意字符) ----
  // 含「绑定/关联」→ 从整句中抽取口令(容忍冒号/无空格/中文说明混杂)
  // 只有口令没有关键词(用户直接甩一个口令)→ 也按绑定处理,别让用户卡住
  // 注:「解除绑定」字面上含「绑定」二字,必须先排除,否则会被误判为绑定指令
  const isUnbindPhrase = /解绑|解除绑定/.test(text);
  const hasBindKeyword = !isUnbindPhrase && /(?:绑定|关联)/.test(text);
  if (hasBindKeyword) {
    const code = extractCodeLoose(text);
    if (!code) return { intent: 'bind_usage', slots };
    return { intent: 'bind', code, slots };
  }
  const bareCode = extractCodeLoose(text);
  if (bareCode && /^\s*(?:HR[-_\s]?)?[A-Za-z0-9]{6}\s*$/i.test(text)) {
    return { intent: 'bind', code: bareCode, slots };
  }

  // ---- 槽位抽取 ----
  // 必须先抽 days 并剔除,否则「未来7天」的 7 会被当成门店序号
  const days = extractDays(text);
  if (days != null) slots.days = days;
  const indexSource = days != null ? text.replace(/未来\s*\d{1,2}\s*天/g, '') : text;
  const index = extractIndex(indexSource);
  if (index != null) slots.index = index;

  // ---- 意图识别 ----
  const intent = matchIntent(text);
  if (!intent) return { intent: 'unknown', slots };
  if (intent === 'bind') return { intent: 'bind_usage', slots }; // 别名命中但无参数(上面已处理带参形态)
  return { intent, slots };
}

// ---- 依赖契约(由守护进程注入;此处定义默认形态供 IDE 感知) ----
// findPendingByCode(code) -> binding|null
// findActiveByChatid(chatid) -> binding|null
// activateBinding(bindingId, chatid, byUserid)
// deactivateBinding(bindingId)
// getBotOwnerUserId(botId) -> userId|null(口令归属校验,可选)
// getTodayPrice(hotelId) -> { hotelName, minPrice, rooms:[{name,minPrice}] }|null
// getCompetitorCompare(hotelId) -> { rows:[{name,minPrice,mine}] }|null
// getRecentAlerts(hotelId, limit) -> [{title,detail,severity,sentAt}]
// listUserHotels(userId) -> [{hotelId, hotelName, minPrice}](「我的酒店」指令)
// now() -> Date

// ---- 文案构造 ----
// 帮助文案由 catalog 派生(单一事实来源)
// 导出:daemon 进群欢迎(enter_chat)不依赖命令路由,直接用这份菜单
export function helpText() {
  return renderHelpText();
}

// 没听懂:不再「请查菜单」,给高频意图猜测 + 菜单(智能引导)
function unknownHint() {
  return renderUnknownText('🤔 没太听懂，你可以这样说：');
}

// 房型状态图标:库里是中文枚举,直接沿用,并给紧张类加警示
const STOCK_ICON = { 充足: '', 偏少: '⚠️', 紧张: '⚠️', 售罄: '🔴' };

// 企微按 markdown_v2 渲染流式回复:表格/列表/加粗是原生语法,显示最稳。
// 房型明细改三列表格(房型/房态/价格),不再手写空格对齐。
function roomTable(rooms, limit = 8) {
  const list = (rooms || []).slice(0, limit);
  if (!list.length) return '';
  return table(
    ['房型', '房态', '价格'],
    list.map((r) => {
      const icon = STOCK_ICON[r.status] || '';
      const stock = [r.status || '', r.stock != null ? `剩 ${r.stock}` : ''].filter(Boolean).join(' ');
      const stockCell = stock ? `${icon} ${stock}`.trim() : '—';
      return [String(r.name || '未命名'), stockCell, `¥${r.minPrice ?? '-'}`];
    }),
  );
}

// ---- 收益解读层(v3:驻店收益经理白话版) ----
// 数据 → 解读 → 行动:每段文案先用数据说话,再给一句白话判断,最后给可执行动作。
// 口吻纪律:像值班收益经理在群里发的一句人话,不像股评。
// 判断动词只用三个:该提价 / 该稳住 / 该放量(缺数据时讲事实不给建议)。
// 金额口径一律绝对差价(¥X),不用百分比。

// 金额差白话:比昨天贵了/便宜了 X 元
function yuanDiffText(d) {
  if (d > 0) return `贵了 ¥${d}`;
  if (d < 0) return `便宜了 ¥${Math.abs(d)}`;
  return '没变化';
}

// 售罄率分档(本身就是百分比指标,保留)
function soldOutBand(rate) {
  if (rate == null) return null;
  if (rate >= 60) return 'hot';
  if (rate >= 30) return 'warm';
  return 'cool';
}

// 概览解读:价格动势(昨日对比) + 售罄分档 + 告警/库存态势,串成一句人话
function smartOverviewComment(o, trend) {
  const parts = [];
  const d = o.trendDiff;
  if (trend === 'up') parts.push(`比昨天贵了 ¥${d},客人还在买`);
  else if (trend === 'down') parts.push(`比昨天便宜了 ¥${Math.abs(d)}`);
  else if (trend === 'flat') parts.push('价格跟昨天一样');
  const band = soldOutBand(o.soldOutRate);
  if (band === 'hot') parts.push('房子卖得很快，不缺客');
  else if (band === 'warm') parts.push('卖房速度正常偏快');
  else if (band != null) parts.push('今天房不紧张');
  const alerts = o.alertCount || 0;
  if (alerts > 0) parts.push(alerts >= 3 ? `今天已有 ${alerts} 条告警，先看告警再动价` : `今天有 ${alerts} 条告警，处理完再调价不迟`);
  return parts.join('；');
}

// 概览动作:按售罄分档给「该提价/该稳住/该放量」
function overviewAction(o) {
  const band = soldOutBand(o.soldOutRate);
  if (band === 'hot') return '不缺客，低价渠道可以先关掉，好卖的房型价格往上提一提';
  if (band === 'warm') return '价格先稳住，盯着下午的售罄率，卖快了再提价';
  return '今天不缺客，维持现价，也可以适当放点折扣拉客';
}

// 价格解读:昨日对比 + 库存状态
function smartPriceComment(p, prev) {
  if (prev?.minPrice != null && p?.minPrice != null) {
    const d = Math.round(p.minPrice - prev.minPrice);
    const tight = (p.rooms || []).filter((r) => r.status === '紧张' || r.status === '偏少').length;
    if (d > 0) return `比昨天贵了 ¥${d}${tight ? '，房不多的房型也敢报这个价' : '，价格守得住'}`;
    if (d < 0) return `比昨天便宜了 ¥${Math.abs(d)}，在主动拉客`; 
    return '价格跟昨天一样，稳着卖';
  }
  const tight = (p?.rooms || []).filter((r) => r.status === '紧张' || r.status === '偏少').length;
  if (tight) return `${tight} 个房型只剩几间了，这价格报得保守了`;
  return '';
}

// 价格动作:与解读呼应(贵了→稳住,便宜了→看库存,房紧→提价)
function priceAction(p, prev) {
  if (prev?.minPrice != null && p?.minPrice != null) {
    const d = Math.round(p.minPrice - prev.minPrice);
    if (d > 0) return '这个价守得住就别再动，等今天的售罄率出来再决定';
  }
  const soldOut = (p?.rooms || []).filter((r) => r.status === '售罄').length;
  if (soldOut > 0) return '有房型已售罄，其他房型可以试着往上提一提价格';
  return '回复「建议」让 AI 结合竞对给个参考价';
}

// 房态解读:售罄/紧张态势白话
function smartStockComment(p) {
  const rooms = p?.rooms || [];
  if (!rooms.length) return '';
  const soldOut = rooms.filter((r) => r.status === '售罄').length;
  const tight = rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length;
  if (soldOut >= rooms.length / 2) return '一半以上的房型都卖完了，今天是卖方市场';
  if (soldOut >= 3) return `${soldOut} 个房型卖完了，照这个速度下午还得再空几个`;
  if (tight >= 3) return `${tight} 个房型只剩几间，照这个速度中午前可能卖完`;
  if (soldOut + tight === 0) return '房型都还宽裕，暂时不缺客';
  return '';
}

// 房态动作
function stockAction(p) {
  const rooms = p?.rooms || [];
  const soldOut = rooms.filter((r) => r.status === '售罄').length;
  const total = rooms.length || 1;
  if (soldOut >= total / 2) return '别再放折扣了，剩下的房型直接提价卖';
  if (soldOut + 0 >= 1) return '已售罄的房型关掉低价渠道；剩下的稳价现卖';
  const tight = rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length;
  if (tight >= 3) return '房紧的房型别放折扣，其它房型正常卖就行';
  return '房置充足，想拉客可以适当放点折扣';
}

// 竞对解读:竞圈区间 + 我方位置,金额口径
function smartCompetitorComment(c) {
  const rows = c?.rows || [];
  const mine = rows[0]?.mine;
  if (mine == null || rows.length < 2) return '';
  const comps = rows.slice(1).filter((r) => r.minPrice != null).map((r) => r.minPrice);
  if (!comps.length) return '';
  const min = Math.min(...comps);
  const max = Math.max(...comps);
  if (mine > max) return `周围对手最低卖 ¥${Math.round(min)}，你比最贵的还贵 ¥${Math.round(mine - max)}，客人容易比价流失`;
  if (mine < min) return `周围对手最低卖 ¥${Math.round(min)}，你比最便宜的还便宜 ¥${Math.round(min - mine)}，客人选你的概率最大`;
  return `对手价格在 ¥${Math.round(min)} 到 ¥${Math.round(max)} 之间，你夹在中间`;
}

// 竞对动作:便宜→可提价试探,贵→需促销/差异,中间→看库存
function competitorAction(c) {
  const rows = c?.rows || [];
  const mine = rows[0]?.mine;
  if (mine == null || rows.length < 2) return '';
  const comps = rows.slice(1).filter((r) => r.minPrice != null).map((r) => r.minPrice);
  if (!comps.length) return '';
  const min = Math.min(...comps);
  const max = Math.max(...comps);
  if (mine < min) return `比对手便宜至少 ¥${Math.round(min - mine)}，如果今天卖得快，可以往上提一提试试水`;
  if (mine > max) return `比对手贵，先看看是不是牌子/房型差异；卖不动的话适当降一点`;
  return '价格跟对手差不多，就拼服务和房型库存了';
}

// 告警解读:多信号合并成一句态势判断
function smartAlertsComment(alerts) {
  if (!alerts?.length) return '没触发任何告警，今天一切正常';
  const high = alerts.filter((a) => a.severity === 'high').length;
  if (high > 0) return `有 ${high} 条需要马上处理的告警，价格或库存正在出状况，先处理再谈调价`;
  return '都是提醒级别的小问题，按顺序处理就行';
}

// 告警处理时限(白话,不带阈值)
function alertDeadlineText(sev) {
  if (sev === 'high') return '需马上处理';
  if (sev === 'medium') return '今天内看完';
  return '有空再看';
}

// 未来解读:哪天开始有变化、贵了还是便宜了
function smartFutureComment(f) {
  const list = (f?.days || []).filter((d) => d && d.minPrice);
  if (list.length < 2) return '';
  const first = list[0].minPrice;
  const last = list.at(-1).minPrice;
  const d = Math.round(last - first);
  const dates = list.length;
  if (d > 0) return `后面 ${dates} 天最低价整体在往上走，最远那天比第一天贵 ¥${d}`;
  if (d < 0) return `后面 ${dates} 天最低价在往下走，最远那天比第一天便宜 ¥${Math.abs(d)}`;
  return `后面 ${dates} 天价格基本没变化，暂时看不出需求起量`;
}

// 未来动作
function futureAction(f) {
  const list = (f?.days || []).filter((d) => d && d.minPrice);
  if (list.length < 2) return '';
  const first = list[0].minPrice;
  const last = list.at(-1).minPrice;
  if (last - first > 0) return '后面几天在涨价，提前把低价房收到高价位';
  if (last - first < 0) return '后面几天在降价，提前锁客比降价后再拉客划算';
  return '远期需求平淡，价格维持现状，等临近再调';
}

function fmtPriceBlock(p, binding, prev) {
  const hotel = binding?.hotelName || p?.hotelName || '';
  if (!p) {
    return [`💰 今日房价 · ${hotel}`, '今天还没采到价格，稍后再试或先看「概览」。'].join('\n');
  }
  const rooms = (p.rooms || []).slice().sort((a, b) => (a.minPrice ?? 0) - (b.minPrice ?? 0));
  const tightCount = rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length;
  const prevLine = prev?.minPrice != null && p.minPrice != null
    ? `　比昨天：${yuanDiffText(Math.round(p.minPrice) - Math.round(prev.minPrice))}`
    : '';
  const summary = [
    `**最低 ¥${p.minPrice ?? '-'}**${p.avgPrice ? ` · 均价 ¥${Math.round(p.avgPrice)}` : ''}${p.soldOutRate != null ? ` · 售罄率 ${Math.round(p.soldOutRate)}%` : ''}`,
    `房型 ${rooms.length} 个${tightCount ? `，${tightCount} 个房不多` : ''}`,
    ...(prevLine ? [prevLine] : []),
  ];
  const detail = roomTable(rooms);
  const comment = smartPriceComment(p, prev);
  const action = priceAction(p, prev);
  const lines = [
    `**💰 今日房价** · ${hotel || '本店'}`,
    ...summary,
    ...(comment ? [``, `💡 收益解读：${comment}`] : []),
    ...(action ? [`💡 这么做：${action}`] : []),
    ...(detail ? ['', detail] : []),
  ];
  return truncateLines(lines.join('\n'));
}

// 竞对价差文案:独立函数,避免嵌套三元难读
function diffText(d) {
  if (d > 0) return `高 ¥${d}`;
  if (d < 0) return `低 ¥${Math.abs(d)}`;
  return '持平';
}

// 竞对:四列表格(店名/价格/价差/距离),价差为绝对金额,竞对动势在名字后标注
function competitorTable(rows) {
  const mine = rows[0]?.mine;
  return table(
    ['对手', '价格', '价差', '距离'],
    rows.map((r) => {
      const price = r.minPrice != null ? `¥${r.minPrice}` : '—';
      let diff = '—';
      if (mine != null && r.minPrice != null) {
        diff = diffText(Math.round(r.minPrice - mine));
      }
      const move = r.prevMinPrice != null && r.minPrice != null
        ? (r.minPrice - r.prevMinPrice > 0 ? ' ↑' : r.minPrice - r.prevMinPrice < 0 ? ' ↓' : '')
        : '';
      const dist = r.distance != null ? `${(r.distance / 1000).toFixed(1)}km` : '—';
      return [String(r.name || '未命名') + move, price, diff, dist];
    }),
  );
}

function fmtCompetitorBlock(c, binding) {
  const hotel = binding?.hotelName || c?.hotelName || '';
  const rows = (c?.rows || []).slice(0, 6);
  const head = `**⚔️ 竞圈比对** · ${hotel || ''}`;
  if (!rows.length) return `${head}\n还没采到对手价格。`;
  const mine = rows[0]?.mine;
  const comment = smartCompetitorComment(c);
  const action = competitorAction(c);
  return truncateLines([
    head,
    ...(mine != null ? [`**我方最低 ¥${mine}**`, ''] : []),
    competitorTable(rows),
    ...(comment ? ['', `💡 收益解读：${comment}`] : []),
    ...(action ? [`💡 这么做：${action}`] : []),
  ].join('\n'));
}

function fmtAlertsBlock(alerts, binding) {
  const hotel = binding?.hotelName || '';
  const head = `**🔔 告警与处理** · ${hotel || ''}`;
  if (!alerts?.length) {
    return truncateLines([
      head,
      '✅ 最近无告警。',
      '',
      '💡 收益解读：没触发任何告警，价格和库存都在正常范围',
      '💡 这么做：回复「概览」看今天整体情况，或「建议」看定价参考',
    ].join('\n'));
  }
  const icon = { high: '🔴', medium: '🟡', low: '🟢' };
  const lines = alerts.slice(0, 5).map((a) => {
    const when = a.sentAt ? `（${relTime(a.sentAt)}）` : '';
    const deadline = alertDeadlineText(a.severity);
    return `${icon[a.severity] || '⚪'} ${a.title || '告警'}${when} — ${deadline}`;
  });
  const comment = smartAlertsComment(alerts);
  return truncateLines([
    head,
    ...lines.map((l) => `- ${l}`),
    '',
    `💡 收益解读：${comment}`,
    '💡 这么做：处理完后回复「概览」，看告警是否已影响整体态势',
  ].join('\n'));
}

function fmtMyHotels(hotels) {
  const head = '**🏨 我的酒店**';
  if (!hotels?.length) return `${head}\n暂无监控中的酒店。`;
  const t = table(
    ['#', '酒店', '最低价'],
    hotels.map((h, i) => [String(i + 1), String(h.hotelName || h.hotelId || ''), h.minPrice ? `¥${h.minPrice}` : '—']),
  );
  return truncateLines([head, t, '💡 在对应店的群里提问，查的就是那家店'].join('\n'));
}

// 数据缺失时的统一话术:不让用户面对空白
function noData(icon, title, hotel, reason = '可能尚未采集数据') {
  return `${icon} ${title}${hotel ? ` · ${hotel}` : ''}\n暂无数据（${reason}）。`;
}

// MM-DD:未来走势用短日期,群里不需看年份
function shortDate(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}-${m[3]}` : String(dateStr || '—');
}

// 涨跌箭头:相对前一天
function trendArrow(current, prev) {
  if (prev == null || current == null) return '';
  const d = Math.round(current - prev);
  if (d > 0) return `↑¥${d}`;
  if (d < 0) return `↓¥${Math.abs(d)}`;
  return '持平';
}

function fmtOverviewBlock(o, binding) {
  const hotel = binding?.hotelName || o?.hotelName || '';
  if (!o) return noData('📊', '今日概览', hotel, '今天还没采到数据');
  const priceLine = [
    `**最低 ${o.minPrice ? `¥${Math.round(o.minPrice)}` : '—'}**`,
    o.avgPrice ? `均价 ¥${Math.round(o.avgPrice)}` : '',
    o.soldOutRate != null ? `售罄率 ${Math.round(o.soldOutRate)}%` : '',
  ].filter(Boolean).join(' · ');
  const roomLine = `房型 ${o.roomCount ?? 0} 个${o.soldOutCount ? `，售罄 ${o.soldOutCount}` : ''}${o.tightCount ? `，房不多 ${o.tightCount}` : ''}`;
  const alertLine = o.alertCount > 0 ? `今日告警 ${o.alertCount} 条` : '今日无告警 ✅';
  const sevIcon = { high: '🔴', medium: '🟡', low: '🟢' };
  const topLine = o.alertCount > 0 && o.topAlert
    ? `${sevIcon[o.topAlert.severity] || '⚪'} 最紧要：${o.topAlert.title}`
    : '';
  // 价格动势:今日 vs 昨日(缺昨日数据则不点评涨跌)
  const trendDiff = o.minPrice != null && o.prevMinPrice != null
    ? Math.round(o.minPrice) - Math.round(o.prevMinPrice) : null;
  const trend = trendDiff == null ? undefined : (trendDiff > 0 ? 'up' : trendDiff < 0 ? 'down' : 'flat');
  const comment = smartOverviewComment({ ...o, trendDiff }, trend);
  const action = overviewAction(o);
  return truncateLines([
    `**📊 收盘概览** · ${hotel || '本店'}`,
    priceLine,
    roomLine,
    alertLine,
    ...(topLine ? [topLine] : []),
    '',
    `💡 收益解读：${comment}`,
    `💡 这么做：${action}`,
  ].join('\n'));
}

function fmtFutureBlock(f, binding, days) {
  const hotel = binding?.hotelName || f?.hotelName || '';
  const title = `未来 ${days || 7} 天价格`;
  const list = (f?.days || []).filter((d) => d && d.date);
  if (!list.length) return noData('📈', title, hotel, '还没采到远期价格');
  const t = table(
    ['日期', '最低', '售罄率', '比前天'],
    list.map((d, i) => {
      const prev = i > 0 ? list[i - 1].minPrice : null;
      const price = d.minPrice ? `¥${Math.round(d.minPrice)}` : '—';
      const rate = d.soldOutRate != null ? `${Math.round(d.soldOutRate)}%` : '—';
      const arrow = trendArrow(d.minPrice, prev) || '—';
      return [shortDate(d.date), price, rate, arrow];
    }),
  );
  const comment = smartFutureComment(f);
  const action = futureAction(f);
  return truncateLines([
    `**📈 ${title}** · ${hotel || '本店'}`,
    t,
    '',
    ...(comment ? [`💡 收益解读：${comment}`] : []),
    ...(action ? [`💡 这么做：${action}`] : []),
  ].join('\n'));
}

function fmtStockBlock(p, binding) {
  const hotel = binding?.hotelName || p?.hotelName || '';
  const rooms = p?.rooms || [];
  if (!rooms.length) return noData('🏷️', '今日房态', hotel, '今天还没采到房态');
  const soldOut = rooms.filter((r) => r.status === '售罄').length;
  const tight = rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length;
  const totalAvail = rooms.reduce((s, r) => s + (r.stock != null && r.status !== '售罄' ? r.stock : 0), 0);
  const summary = [
    totalAvail > 0 ? `还能卖 ${totalAvail} 间` : '',
    soldOut ? `🔴 售罄 ${soldOut} 个` : '',
    tight ? `⚠️ 房不多 ${tight} 个` : '',
    !soldOut && !tight ? '✅ 各房型都还宽裕' : '',
  ].filter(Boolean).join(' · ');
  const comment = smartStockComment(p);
  const action = stockAction(p);
  return truncateLines([
    `**🏷️ 库存房态** · ${hotel || '本店'}`,
    summary,
    ...(comment ? [`💡 收益解读：${comment}`] : []),
    ...(action ? [`💡 这么做：${action}`] : []),
    '',
    roomTable(rooms),
  ].join('\n'), 18);
}

// 剥掉文案里自带的「建议：/建议: 」前缀:库里 action 字段常已带前缀,
// 渲染时原本会变成「建议动作：建议：…」的重复
function stripAdvicePrefix(text) {
  return String(text ?? '').trim().replace(/^建议\s*[：:]\s*/, '');
}

// AI 建议触发规则翻译:pointAdvice.basis 里的信号 → 常设规则的人话版。
// 只列触发过的信号,不展示阈值数字(讲事实不给公式)。
function adviceRuleLines(a) {
  const basis = a?.basis || {};
  const signals = a?.reasonSignals || [];
  const lines = [];
  if (signals.includes('tightRate') && basis.tightRate != null) {
    lines.push(`现在有 ${Math.round(basis.tightRate)}% 的房型只剩几间房了`);
  }
  if (signals.includes('soldOutAvg') && basis.soldOutAvg != null) {
    lines.push(`这一周平均每天卖掉 ${Math.round(basis.soldOutAvg)}%，需求热度不低`);
  }
  if (signals.includes('nearbyAvg') && basis.nearbyAvg != null) {
    const gap = basis.gapVsNearby;
    if (gap != null) {
      lines.push(gap < 0
        ? `你的价格比周围对手均价便宜 ¥${Math.round(Math.abs(gap))}`
        : `你的价格比周围对手均价贵 ¥${Math.round(gap)}`);
    }
  }
  if (signals.includes('volatility') && basis.volatility != null) {
    lines.push(basis.volatility >= 15 ? '最近价格变动比较大，建议按天盯' : '最近价格很稳，不用天天调');
  }
  return lines;
}

// 数据穿透段:daemon 提供的 insights(跟昨天比/跟上周比/近7天区间/对手动静) → 白话行
function adviceInsightLines(a) {
  const ins = a?.insights || {};
  const lines = [];
  if (ins.vsYesterday != null) {
    lines.push(ins.vsYesterday > 0
      ? `跟昨天比：贵了 ¥${Math.round(ins.vsYesterday)}`
      : ins.vsYesterday < 0
        ? `跟昨天比：便宜了 ¥${Math.round(Math.abs(ins.vsYesterday))}`
        : '跟昨天比：价格没变');
  }
  if (ins.vsLastWeek != null) {
    lines.push(ins.vsLastWeek > 0
      ? `跟上周同一天比：贵了 ¥${Math.round(ins.vsLastWeek)}`
      : ins.vsLastWeek < 0
        ? `跟上周同一天比：便宜了 ¥${Math.round(Math.abs(ins.vsLastWeek))}`
        : '跟上周同一天比：价格没变');
  }
  if (ins.weekRange && ins.weekPosition) {
    lines.push(`近 7 天最低价在 ¥${ins.weekRange[0]} ~ ¥${ins.weekRange[1]} 之间，今天${ins.weekPosition}`);
  }
  if (Array.isArray(ins.competitorMoves) && ins.competitorMoves.length) {
    const moves = ins.competitorMoves.slice(0, 3).map((m) => {
      if (m.diff > 0) return `${m.name} 贵了 ¥${Math.round(m.diff)}`;
      if (m.diff < 0) return `${m.name} 便宜了 ¥${Math.round(Math.abs(m.diff))}`;
      return `${m.name} 没变`;
    });
    lines.push(`对手的动静：${moves.join('，')}`);
  }
  return lines;
}

function fmtAdviceBlock(a, binding) {
  const hotel = binding?.hotelName || a?.hotelName || '';
  if (!a) return noData('🤖', 'AI 建议', hotel, '还没生成过建议，回复「概览」触发一次采集');
  // 只输出有内容的段落,避免空标题堆砌
  const sections = [
    ['定价参考', a.summary],
    ['趋势', a.trend],
    ['库存', a.inventory],
    ['建议动作', stripAdvicePrefix(a.action)],
  ].filter(([, v]) => v != null && String(v).trim() !== '');
  if (!sections.length) return noData('🤖', 'AI 建议', hotel, '还没生成过建议');
  const body = sections.map(([label, value]) => `- **${label}**：${String(value).trim()}`);

  const insight = adviceInsightLines(a);
  const rules = adviceRuleLines(a);
  return truncateLines([
    `**🤖 收益经理建议** · ${hotel || '本店'}`,
    ...body,
    ...(insight.length ? ['', '**数据穿透**', ...insight.map((l) => `- ${l}`)] : []),
    ...(rules.length ? ['', '**为什么这么建议**', ...rules.map((l) => `- ${l}`)] : []),
    '',
    a.generatedAt ? `（基于${relTime(a.generatedAt)}的采集数据）` : '（建议仅供参考）',
    '💡 这么做：按上面方向执行后，回复「竞对」验证对手是否跟进',
  ].join('\n'), 24);
}

// ---- 一群多店:当前门店解析 ----

// 列出本群全部 active 绑定。
// 优先用 listActiveByChatid(多店);旧契约 findActiveByChatid 降级为单店。
async function listChatBindings(chatid, deps) {
  if (typeof deps.listActiveByChatid === 'function') {
    const list = await deps.listActiveByChatid(chatid);
    return Array.isArray(list) ? list.filter(Boolean) : [];
  }
  if (typeof deps.findActiveByChatid === 'function') {
    const one = await deps.findActiveByChatid(chatid);
    return one ? [one] : [];
  }
  return [];
}

// 当前门店:chatSelectedAt 最大者 → 回退 activatedAt → 回退列表末位。
// 回退链保证任何脏数据下都能确定一家,不会因缺时间字段而查不出东西。
function currentOf(list) {
  if (!list.length) return null;
  const ts = (b) => {
    const t = b.chatSelectedAt || b.activatedAt;
    const n = t ? new Date(t).getTime() : NaN;
    return Number.isFinite(n) ? n : -Infinity;
  };
  return list.slice().sort((a, b) => ts(b) - ts(a))[0];
}

// 序号 → 门店(1-based)。越界返回 null,由调用方给出范围提示
function pickByIndex(list, index) {
  const ordered = orderForDisplay(list);
  if (!Number.isInteger(index) || index < 1 || index > ordered.length) return null;
  return ordered[index - 1];
}

// 展示顺序:当前门店置顶,其余按激活时间升序。
// 让「1」始终是当前门店,降低多店群的误操作概率。
function orderForDisplay(list) {
  const cur = currentOf(list);
  const rest = list.filter((b) => b !== cur).slice().sort((a, b) => {
    const ta = a.activatedAt ? new Date(a.activatedAt).getTime() : 0;
    const tb = b.activatedAt ? new Date(b.activatedAt).getTime() : 0;
    return ta - tb;
  });
  return [cur, ...rest].filter(Boolean);
}

// 序号越界时的统一提示
function outOfRangeHint(list) {
  const n = list.length;
  return `序号超出范围：本群只有 ${n} 家门店（1-${n}）。`;
}

function fmtChatHotelsBlock(list) {
  const ordered = orderForDisplay(list);
  const head = '**🏨 本群已绑定门店**';
  if (!ordered.length) {
    return 'ℹ️ 本群尚未绑定酒店\n在 App「我的 → 智能机器人与群通知」生成口令后，发送：绑定 <口令>';
  }
  const current = currentOf(list);
  const t = table(
    ['#', '门店', '状态'],
    ordered.map((b, i) => {
      const name = b.hotelName || b.hotelId || '未命名门店';
      return [String(i + 1), String(name), b === current ? '✅ 当前' : ''];
    }),
  );
  const footer = ordered.length > 1
    ? '💡 切换：@机器人 切换 <序号>'
    : '💡 一个群可绑定多家门店，在 App 为本店生成口令后发送「绑定 <口令>」';
  return truncateLines([head, t, '', footer].join('\n'));
}

// ---- 主路由 ----
export async function handleAibotCommand(frameInfo, deps) {
  try {
    const body = frameInfo?.frame?.body;
    if (!body) return HANDLER_NO_REPLY;
    // 单聊(人视角)走独立分支:群逻辑一行不动,零回归风险。
    if (body.chattype === 'single') return handleSingleChat(frameInfo, deps);
    if (body.chattype !== 'group') return HANDLER_NO_REPLY;

    const text = extractMentionText(body.text?.content);
    // 只 @ 了机器人、后面没跟指令:当作第一次打招呼,列出可用指令。
    // 企微没有「被拉进群」回调,这是群里能可靠发出菜单的时机。
    if (!text) {
      const raw = String(body.text?.content || '').trim();
      if (raw.startsWith('@')) {
        return { kind: 'reply', content: renderUnknownText('👋 我是 HotelRadar 助手，可用指令如下：') };
      }
      return HANDLER_NO_REPLY;
    }

    // 注:slots(门店序号/未来天数)要到批次 3/4 才有消费方,此处暂不声明,
    // 避免出现「声明了但没用」的死变量。
    // slots 消费方:future 用 days 控制跨度;index 留给批次 4 的多店指令
    const { intent: cmd, code, slots } = parseIntent(text);
    const chatid = body.chatid;

    // 群消息记录(二期任务闭环管道):记录发言者 userid + 解析出的 intent,失败不影响回复
    const groupFromUserid = body.from?.userid || '';
    if (cmd && cmd !== 'unknown' && groupFromUserid && typeof deps.logGroupMsg === 'function') {
      try {
        await deps.logGroupMsg(chatid, groupFromUserid, cmd);
      } catch (e) {
        console.error('[aibot] 群消息记录失败:', e.message);
      }
    }

    // 帮助与绑定指令:任何群可用
    if (cmd === 'help') return { kind: 'reply', content: helpText() };

      if (cmd === 'alert_setting') {
      return { kind: 'reply', content: '请在企微私聊机器人发送「告警设置」查看或修改通知模式，群聊内不修改账号级设置。' };
    }

    // 未识别的表达:先给「没听懂 + 常见用法」引导。
    // (批次 5 会在这里接 LLM 意图兜底,失败仍回落本文案)
    if (cmd === 'unknown') {
      return { kind: 'reply', content: unknownHint() };
    }

    if (cmd === 'bind' || cmd === 'bind_usage') {
      if (cmd === 'bind_usage') {
        return { kind: 'reply', content: ['**📌 绑定本群**', '- 用法：绑定 <口令>', '- 口令在 App「我的 → 智能机器人与群通知」生成'].join('\n') };
      }
      const pending = await deps.findPendingByCode(code);
      if (!pending || !isBindingCodeValid(pending, code)) {
        return { kind: 'reply', content: '口令无效或已过期,请在「我的 → 消息通知」重新生成后再试。' };
      }
      // 口令归属校验:口令对应的绑定必须挂在本台机器人上(绑定无 botRef 或 botRef 不匹配均拒绝)。
      // (共享机器人可服务多账号,不再要求口令账号 == 机器人 owner,只要求 botRef 匹配,防串台)
      if (typeof deps.getBindingBotId === 'function') {
        const bindingBotId = await deps.getBindingBotId(pending);
        if (!bindingBotId || bindingBotId !== frameInfo.botId) {
          return { kind: 'reply', content: '口令与机器人不匹配,请用生成口令时选定的机器人完成绑定。' };
        }
      }
      // 同一机器人可能有多条 pending 绑定(理论上),按口令找到的就是目标
      await deps.activateBinding(pending, chatid, body.from?.userid);
      const hotelLabel = pending.hotelName || pending.hotelId;
      // 激活后回查本群门店数:多店群要告知用户如何切换
      let siblingCount = 0;
      try {
        if (typeof deps.listActiveByChatid === 'function') {
          const after = await deps.listActiveByChatid(chatid);
          siblingCount = Array.isArray(after) ? after.length : 0;
        }
      } catch { /* 统计失败不影响绑定结果 */ }
      const tail = siblingCount > 1
        ? [
          `本群现有 ${siblingCount} 家门店，当前查询「${hotelLabel}」。`,
          '• 查看列表：回复「本群酒店」',
          '• 切换门店：回复「切换 <序号>」',
        ]
        : ['本群将接收该酒店的告警与查询服务。', '• 回复「概览」一屏看今日情况', '• 回复「指令」查看全部用法'];
      return {
        kind: 'reply',
        content: [`✅ 已绑定「${hotelLabel}」`, '', ...tail].join('\n'),
      };
    }

    // 其余指令要求群已激活。
    // 一群多店:取出本群全部 active 绑定,再按 chatSelectedAt 定出当前门店。
    const chatBindings = await listChatBindings(chatid, deps);
    if (!chatBindings.length) {
      return {
        kind: 'reply',
        content: [
          '**ℹ️ 本群尚未绑定酒店**',
          '- 打开 App「我的 → 智能机器人与群通知」',
          '- 选择本店并生成口令',
          '- 在本群发送：绑定 <口令>',
        ].join('\n'),
      };
    }

    // 带序号时一次性指定门店(不改变当前门店);序号越界则提示范围
    let binding = currentOf(chatBindings);
    if (slots.index != null && !['chat_hotels', 'switch'].includes(cmd)) {
      const picked = pickByIndex(chatBindings, slots.index);
      if (!picked) return { kind: 'reply', content: outOfRangeHint(chatBindings) };
      binding = picked;
    }

    switch (cmd) {
      case 'overview': {
        const o = typeof deps.getOverview === 'function' ? await deps.getOverview(binding.userId, binding.hotelId) : null;
        return { kind: 'reply', content: fmtOverviewBlock(o, binding) };
      }
      case 'price': {
        const p = await deps.getTodayPrice(binding.userId, binding.hotelId);
        return { kind: 'reply', content: fmtPriceBlock(p, binding, { minPrice: p?.prevMinPrice }) };
      }
      case 'future': {
        const days = slots.days || 7;
        const f = typeof deps.getFuturePrices === 'function' ? await deps.getFuturePrices(binding.userId, binding.hotelId, days) : null;
        return { kind: 'reply', content: fmtFutureBlock(f, binding, days) };
      }
      case 'stock': {
        const p = await deps.getTodayPrice(binding.userId, binding.hotelId);
        return { kind: 'reply', content: fmtStockBlock(p, binding) };
      }
      case 'advice': {
        const a = typeof deps.getAdvice === 'function' ? await deps.getAdvice(binding.userId, binding.hotelId) : null;
        return { kind: 'reply', content: fmtAdviceBlock(a, binding) };
      }
      case 'competitor': {
        const c = await deps.getCompetitorCompare(binding.userId, binding.hotelId);
        return { kind: 'reply', content: fmtCompetitorBlock(c, binding) };
      }
      case 'alerts': {
        const alerts = await deps.getRecentAlerts(binding.userId, binding.hotelId, 5);
        return { kind: 'reply', content: fmtAlertsBlock(alerts, binding) };
      }
      case 'myhotels': {
        if (typeof deps.listUserHotels !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const hotels = await deps.listUserHotels(binding.userId);
        return { kind: 'reply', content: fmtMyHotels(hotels) };
      }
      case 'chat_hotels': {
        return { kind: 'reply', content: fmtChatHotelsBlock(chatBindings) };
      }
      case 'switch': {
        const n = chatBindings.length;
        if (n <= 1) {
          return { kind: 'reply', content: `本群只绑定了 1 家门店，无需切换。\n如需接入更多门店，请在 App 生成口令后发送：绑定 <口令>` };
        }
        if (slots.index == null) {
          return { kind: 'reply', content: `用法：@机器人 切换 <序号>\n回复「本群酒店」查看可用序号（1-${n}）。` };
        }
        const target = pickByIndex(chatBindings, slots.index);
        if (!target) return { kind: 'reply', content: outOfRangeHint(chatBindings) };
        if (typeof deps.switchChatHotel === 'function') {
          await deps.switchChatHotel(chatid, target);
        }
        return {
          kind: 'reply',
          content: [
            `✅ 已切换到「${target.hotelName || target.hotelId}」`,
            '',
            '后续不带序号的查询都会针对这家门店。',
          ].join('\n'),
        };
      }
      case 'notify_every':
      case 'notify_daily':
      case 'notify_off': {
        if (typeof deps.setUserNotifyMode !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const modeMap = { notify_every: 'every', notify_daily: 'daily', notify_off: 'alerts_only' };
        const mode = modeMap[cmd];
        await deps.setUserNotifyMode(binding.userId, mode);
        const labelMap = {
          every: '每次采集都播报',
          daily: '每天一次（下午 2 点后生成 AI 日报）',
          alerts_only: '不播报采集，只保留告警',
        };
        return {
          kind: 'reply',
          content: [
            `✅ 采集播报已设为「${labelMap[mode]}」`,
            '',
            '该设置对全部门店生效，也可在 App「我的 → 告警通知」修改。',
          ].join('\n'),
        };
      }
      case 'unbind': {
        await deps.deactivateBinding(binding);
        return {
          kind: 'reply',
          content: [
            `✅ 已解绑「${binding.hotelName || binding.hotelId}」`,
            chatBindings.length > 1 ? `本群还剩 ${chatBindings.length - 1} 家门店，回复「本群酒店」查看。` : '本群已无绑定门店。',
            '如需重新接入，请在 App 生成新口令后发送：绑定 <口令>',
          ].join('\n'),
        };
      }
      default:
        return { kind: 'reply', content: helpText() };
    }  } catch (err) {
    console.error('[aibot] 指令处理异常:', err.message);
    // 唯一索引冲突单独给可读文案:用户看到「执行出现错误」完全无法自救。
    // (一群多店上线后,同群绑第二家店已不再冲突;此处主要覆盖
    //  「一店一群」被并发双击等情况)
    if (err?.code === 11000) {
      return {
        kind: 'reply',
        content: [
          '**⚠️ 操作未完成：该门店或该群已存在绑定**',
          '- 若门店已在其他群绑定：请先在原群发送「解绑」',
          '- 若本群已绑定该店：回复「本群酒店」查看',
        ].join('\n'),
      };
    }
    return { kind: 'reply', content: '😥 指令执行出现错误，请稍后再试。' };
  }
}

// ---- 单聊路由(人视角) ----
// 与群聊严格分离:群聊 = 一店一群(chatid 维度),单聊 = 一个人(wecomUserid 维度)。
// 身份来自 AibotIdentity(botRef × wecomUserid),不依赖任何群绑定。

// 冷启动引导(未配对):先给价值说明,再给配对步骤。
// 依据:企微用户私聊机器人时没有任何上下文,一上来就要求发口令会劝退。
export const SINGLE_PAIR_GUIDE = [
  '**👋 我是 HotelRadar 酒店助手**',
  '',
  '我可以帮你盯房价、看库存、比竞对、收告警，还能让 AI 给调价建议。',
  '',
  '**先完成配对（只需一次）**',
  '1. 打开手机端「我的」→「智能机器人」',
  '2. 点「生成配对口令」，得到形如 `HR-XXXXXX` 的口令',
  '3. 把口令直接发给我',
  '',
  '💡 配对后你可以直接说：「全部门店」「价格」「告警」「建议」',
].join('\n');

// 单聊屏蔽的群语义指令(单聊无「群」,这些指令在单聊无意义)
const GROUP_ONLY_INTENTS = new Set([
  'bind', 'bind_usage', 'unbind', 'chat_hotels', 'switch',
]);

// 单聊下钻会话:key = `${botId}:${wecomUserid}` → { rows, ts }
// 简版实现:进程内 Map + TTL,重启即失效(可接受,重发「全部门店」即可重建)
const singleSession = new Map();
const SINGLE_SESSION_TTL_MS = 30 * 60 * 1000;
const SINGLE_SESSION_MAX = 1000;

function rememberSingleMenu(botId, wecomUserid, rows) {
  if (singleSession.size >= SINGLE_SESSION_MAX) {
    // 简单淘汰:删除最早插入的一批,防内存无限增长
    const keys = [...singleSession.keys()].slice(0, Math.ceil(SINGLE_SESSION_MAX * 0.1));
    for (const k of keys) singleSession.delete(k);
  }
  singleSession.set(`${botId}:${wecomUserid}`, { rows, ts: Date.now(), current: null });
}

function takeSingleMenu(botId, wecomUserid) {
  const key = `${botId}:${wecomUserid}`;
  const s = singleSession.get(key);
  if (!s) return null;
  if (Date.now() - s.ts > SINGLE_SESSION_TTL_MS) {
    singleSession.delete(key);
    return null;
  }
  return s;
}

// 拆「序号+功能」输入:支持「3」「3 价格」「价格3」三种形态,拆出序号与剩余功能词
function splitDrillNumber(text) {
  const t = String(text || '').trim();
  let m = t.match(/^(\d{1,2})\s*(.*)$/);
  if (m) return { n: Number(m[1]), rest: (m[2] || '').trim() };
  // 功能词在前、序号在后(仅当结尾是 1~2 位数字,避免误伤「未来7天」这类词)
  m = t.match(/^(.*\S)\s*(\d{1,2})$/);
  if (m) return { n: Number(m[2]), rest: (m[1] || '').trim() };
  return null;
}

// 单店查询分发:按 intent 调对应 deps 并渲染,返回文案;非单店意图返回 null
async function runSingleHotelIntent(intent, identity, deps, target) {
  switch (intent) {
    case 'price':
    case 'stock': {
      const p = await deps.getTodayPrice(identity.userId, target.hotelId);
      return fmtPriceBlock(p, target, { minPrice: p?.prevMinPrice });
    }
    case 'future': {
      const f = typeof deps.getFuturePrices === 'function'
        ? await deps.getFuturePrices(identity.userId, target.hotelId, 7) : null;
      return fmtFutureBlock(f, target, 7);
    }
    case 'competitor': {
      const c = await deps.getCompetitorCompare(identity.userId, target.hotelId);
      return fmtCompetitorBlock(c, target);
    }
    case 'advice': {
      const a = typeof deps.getAdvice === 'function'
        ? await deps.getAdvice(identity.userId, target.hotelId) : null;
      return fmtAdviceBlock(a, target);
    }
    case 'alerts': {
      const alerts = await deps.getRecentAlerts(identity.userId, target.hotelId, 5);
      return fmtAlertsBlock(alerts, target);
    }
    case 'overview': {
      const o = typeof deps.getOverview === 'function'
        ? await deps.getOverview(identity.userId, target.hotelId) : null;
      return fmtOverviewBlock(o, target);
    }
    default:
      return null;
  }
}

// 单聊命令派生帮助文案(人视角)
function singleHelpText() {
  return [
    '**🤖 酒店助手 · 个人版**',
    '',
    '📊 **查询**',
    '- 全部门店 —— 所有门店一屏概览（带序号）',
    '- 回复序号或「序号+功能」 —— 查指定门店（如「2」「2 价格」）',
    '- 概览 / 价格 / 库存 —— 单店明细与点评',
    '- 未来 —— 未来 7 天走势',
    '- 竞对 —— 周边比价与位置点评',
    '- 告警 —— 最近预警与处理优先级',
    '- 建议 —— AI 调价参考',
    '',
    '⚙️ **设置**',
    '- 告警设置 —— 查看/切换告警通知模式（双通知 / 仅群通知）',
    '- 我的酒店 —— 门店列表',
    '',
    '💡 绑定门店、切换门店等群指令，请在门店群内 @机器人 使用',
  ].join('\n');
}

export async function handleSingleChat(frameInfo, deps) {
  const body = frameInfo?.frame?.body;
  const wecomUserid = body?.from?.userid;
  // 单聊帧必带 from.userid；缺失时无身份可查，静默不回复(避免对系统帧刷屏)。
  if (!wecomUserid) return HANDLER_NO_REPLY;
  let identity = null;
  try {
    identity = await deps.findIdentity(frameInfo.botId, wecomUserid);
  } catch (err) {
    // 查身份失败按「未配对」处理:宁可多给一次引导,也不要报错吓到用户。
    console.error('[aibot] 单聊身份查询失败:', err.message);
  }
  const active = identity && identity.status === 'active' ? identity : null;
  return handleSingleCommand(frameInfo, deps, active, wecomUserid);
}

// 单聊指令分发(已配对走人视角指令集,未配对走冷启动引导)
async function handleSingleCommand(frameInfo, deps, identity, wecomUserid = '') {
  // 未配对:先尝试口令配对,再回落冷启动引导
  if (!identity) {
    const raw = frameInfo?.frame?.body?.text?.content || '';
    const userid = frameInfo?.frame?.body?.from?.userid;
    const normalized = normalizeBindingCode(raw);
    if (normalized && userid) {
      const hash = hashBindingCode(normalized);
      const pending = typeof deps.findPendingIdentityByCode === 'function'
        ? await deps.findPendingIdentityByCode(frameInfo.botId, hash)
        : null;
      if (pending && isBindingCodeValid(pending, normalized)) {
        await deps.activateIdentity(pending._id, userid);
        return {
          kind: 'reply',
          content: [
            '✅ 配对成功！以后在这里就能直接查数据。',
            '你可以这样开始：',
            '- 「全部门店」—— 看所有门店今日情况，回复序号可下钻单店',
            '- 「告警」—— 看最近预警与处理建议',
            '- 「建议」—— 让 AI 结合竞对给调价参考',
            '',
            '💡 门店群里的「绑定 / 切换」指令在群里用，这里负责随时查数据',
          ].join('\n'),
        };
      }
      return { kind: 'reply', content: '口令无效或已过期，请在 App 重新生成后再发给我。' };
    }
    return { kind: 'reply', content: SINGLE_PAIR_GUIDE };
  }

  const raw = frameInfo?.frame?.body?.text?.content || '';
  const text = String(raw || '').trim();

  // 「全部门店概览」优先匹配:由 listAllHotelsOverview 提供数据,逐店一行
  if (/全部门店|所有门店|门店概览/.test(text)) {
    if (typeof deps.listAllHotelsOverview !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const rows = (await deps.listAllHotelsOverview(identity.userId)) || [];
    if (!rows.length) return { kind: 'reply', content: '你还没有监控中的门店。' };
    const lines = [`**📊 我的门店概览**（${rows.length} 家）`];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const price = r.minPrice != null ? `¥${Math.round(r.minPrice)}` : '—';
      const sold = r.soldOutRate != null ? ` ｜ 售罄率 ${Math.round(r.soldOutRate)}%` : '';
      const alert = r.alertCount > 0 ? ` ｜ 🔴 ${r.alertCount} 条告警` : ' ｜ —';
      lines.push(`${i + 1}. ${r.hotelName || r.hotelId}：最低 ${price}${sold}${alert}`);
    }
    lines.push('', '💡 回复序号可查单店详情，也可「序号+功能」直查（如「2」「2 价格」「2告警」）');
    rememberSingleMenu(frameInfo?.botId, wecomUserid,
      rows.map((r) => ({ hotelId: r.hotelId, hotelName: r.hotelName || r.hotelId })));
    return { kind: 'reply', content: lines.join('\n') };
  }

  // 简版下钻:「3」「3 价格」「价格3」命中上一次「全部门店」列表;
  // 会话记住「当前选中门店」,后续裸功能词(如「价格」)也查这家
  const sess = takeSingleMenu(frameInfo?.botId, wecomUserid);
  const drill = splitDrillNumber(text);
  if (drill && sess) {
    const idx = drill.n - 1;
    if (idx >= sess.rows.length) {
      return { kind: 'reply', content: `序号超出范围（共 ${sess.rows.length} 家），回复「全部门店」可重新查看。` };
    }
    const picked = sess.rows[idx];
    const targetCtx = { hotelName: picked.hotelName || picked.hotelId, hotelId: picked.hotelId };
    const restIntent = drill.rest ? parseIntent(drill.rest).intent : 'overview';
    const block = await runSingleHotelIntent(restIntent, identity, deps, targetCtx);
    if (block != null) {
      sess.current = idx;
      sess.ts = Date.now(); // 命中续期:会话内继续聊不中断
      return { kind: 'reply', content: block };
    }
    // 功能词不可识别:落回正常解析,且不设置当前门店
  }

  const { intent } = parseIntent(text);

  if (intent === 'alert_setting') {
    const normalized = text.replace(/\s+/g, '');
    if (normalized.includes('双通知') || normalized.includes('双推') || normalized.includes('群+私聊')) {
      await deps.setAlertPushMode?.(identity.userId, 'both');
      return { kind: 'reply', content: '✅ 已切换为「群 + 私聊」：每家门店先通知绑定群，再通知你；群不可用时由私聊保障送达。' };
    }
    if (normalized.includes('仅私聊')) {
      await deps.setAlertPushMode?.(identity.userId, 'private');
      return { kind: 'reply', content: '✅ 已切换为「仅私聊」：告警只通知你本人，不发门店群。' };
    }
    const mode = await deps.getAlertPushMode?.(identity.userId);
    return { kind: 'reply', content: [
      '**🔔 告警通知设置**',
      `当前默认：${mode === 'both' || mode === 'group' ? '群 + 私聊' : '仅私聊'}`,
      '',
      '- 回复「群 + 私聊」：门店群成功通知后也私聊你；群失败时私聊保障送达',
      '- 回复「仅私聊」：只通知你本人',
      '',
      '💡 可在 App 为单家门店单独设置通知方式。',
    ].join('\n') };
  }

  if (intent === 'help' || intent === 'unknown') {
    return { kind: 'reply', content: singleHelpText() };
  }
  // 群语义指令在单聊屏蔽:告知需在群里使用
  if (GROUP_ONLY_INTENTS.has(intent)) {
    return { kind: 'reply', content: '该指令需在门店群里使用（@机器人 发送）。' };
  }

  // 其余单店查询:会话已选中门店优先,否则用账号名下第一家
  const hotels = typeof deps.listUserHotels === 'function'
    ? await deps.listUserHotels(identity.userId) : [];
  if (!hotels || !hotels.length) {
    return { kind: 'reply', content: '你还没有监控中的门店，请先在 App 添加酒店。' };
  }
  let target = hotels[0];
  const picked = sess?.current != null ? sess.rows[sess.current] : null;
  if (picked) {
    target = { hotelName: picked.hotelName || picked.hotelId, hotelId: picked.hotelId };
  }
  const targetCtx = { hotelName: target.hotelName || target.hotelId, hotelId: target.hotelId };

  const block = await runSingleHotelIntent(intent, identity, deps, targetCtx);
  if (block != null) return { kind: 'reply', content: block };
  if (intent === 'myhotels') return { kind: 'reply', content: fmtMyHotels(hotels) };
  return { kind: 'reply', content: singleHelpText() };
}
