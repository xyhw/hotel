// src/aibot/commandRouter.mjs
// 群消息命令路由:解析「@机器人 <指令>」→ 查依赖 → 生成回复。
// 纯函数核心(handleAibotCommand + 注入 deps),守护进程负责接线与发送,
// 这里只决定「回什么」,不做 IO 细节 —— 可单测、可复用。

import { isBindingCodeValid, normalizeBindingCode, hashBindingCode } from './bindingCode.mjs';
import { appendH5Link, appendIntentDetailLink } from './h5Links.mjs';
import { buildAliasMap, renderHelpText, renderUnknownText, getIntent, renderSingleHelpText } from './catalog.mjs';
import { relTime, table, truncateLines, clipText } from './replyFormat.mjs';
import { buildNearbyHotelsReply, parseNearbyAnchor, parseNearbyCoords } from './nearbyHotels.mjs';
import { normalizePhone } from '../util/phone.mjs';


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
  'advice_review',
  'myhotels',
  'all_hotels',
  'chat_hotels',
  'switch',
  'notify_every',
  'notify_daily',
  'notify_off',
  'alert_setting',
  'my_plan',
  'scrape_now',
  'nearby',
  'hotel_add',
  'hotel_remove',
  'competitor_add',
  'competitor_remove',
  'profile_rename',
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
  // 注意:mine 是逐行重复的「我方价」字段,rows 本身就是全部对手——
  // 不能再 slice(1),那会漏掉第一个(往往是最便宜的)对手,导致解读口径错。
  if (mine == null || !rows.length) return '';
  const comps = rows.filter((r) => r.minPrice != null).map((r) => r.minPrice);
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
  // 同上:mine 逐行重复,rows 全是对手,不可 slice(1) 漏掉首个对手
  if (mine == null || !rows.length) return '';
  const comps = rows.filter((r) => r.minPrice != null).map((r) => r.minPrice);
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
    rows.map((r, i) => {
      const price = r.minPrice != null ? `¥${r.minPrice}` : '—';
      let diff = '—';
      if (mine != null && r.minPrice != null) {
        diff = diffText(Math.round(r.minPrice - mine));
      }
      const move = r.prevMinPrice != null && r.minPrice != null
        ? (r.minPrice - r.prevMinPrice > 0 ? ' ↑' : r.minPrice - r.prevMinPrice < 0 ? ' ↓' : '')
        : '';
      const dist = r.distance != null ? `${(r.distance / 1000).toFixed(1)}km` : '—';
      // 企微二期 P0-4:对手列加序号,用户可对上「第 N 家」——与「移除竞对」列表口径一致
      return [`${i + 1}. ${String(r.name || '未命名')}${move}`, price, diff, dist];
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
  // 告警 title 形如「{店名} · {规则名}」,而标题行已带店名——
  // 行内再去掉店名前缀,避免列表里每行重复 22 字店名把行宽撑到 80+。
  const stripHotel = (t) => {
    const s = String(t || '');
    if (!hotel) return s;
    const prefix = `${hotel} · `;
    return s.startsWith(prefix) ? s.slice(prefix.length) : s;
  };
  const lines = alerts.slice(0, 5).map((a) => {
    const when = a.sentAt ? `（${relTime(a.sentAt)}）` : '';
    const deadline = alertDeadlineText(a.severity);
    return `${icon[a.severity] || '⚪'} ${stripHotel(a.title) || '告警'}${when} — ${deadline}`;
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

// 企微二期 P0:我的套餐渲染。数据来自 deps.getMyPlan(与 H5 同源结算)。
function fmtMyPlanBlock(plan) {
  const head = '**💎 我的套餐**';
  if (!plan) return `${head}\n暂无套餐信息。`;
  const lines = [head];
  const expiry = plan.planExpiry ? `（有效期至 ${new Date(plan.planExpiry).toISOString().slice(0, 10)}）` : '';
  lines.push(`当前档位：${plan.planName}${expiry}`);
  lines.push('');
  lines.push(`🏨 监控酒店：${plan.hotelCount}/${plan.hotelLimit > 0 ? plan.hotelLimit : '不限'}`);
  lines.push(`⚡ 立即采集：今日剩 ${plan.instantScrapeDailyLimit > 0 ? Math.max(plan.instantScrapeDailyLimit - plan.instantScrapeUsed, 0) : '不限'}${plan.instantScrapeDailyLimit > 0 ? `（${plan.instantScrapeUsed}/${plan.instantScrapeDailyLimit}）` : ''}`);
  lines.push(`🤖 AI 建议：本月剩 ${plan.aiAdviceMonthlyLimit > 0 ? Math.max(plan.aiAdviceMonthlyLimit - plan.aiAdviceUsed, 0) : '不限'}${plan.aiAdviceMonthlyLimit > 0 ? `（${plan.aiAdviceUsed}/${plan.aiAdviceMonthlyLimit}）` : ''}`);
  lines.push(`👥 竞对名额：每店 ${plan.competitorLimit > 0 ? plan.competitorLimit : '不限'} 家`);
  lines.push('');
  if (plan.planCode === 'free') {
    lines.push('💡 升级专业版可解锁更多酒店与配额');
  }
  return truncateLines(lines.join('\n'));
}

// 企微二期 P0:立即采集 60 秒防重(单人同类型操作限频,群/单聊同账号统一生效)。
// 模块级内存态,daemon 单进程内有效,重启清零(可接受:防的是误触连点,不是审计)。
const SCRAPE_NOW_COOLDOWN_MS = 60_000;
const scrapeNowLastAt = new Map(); // userId → 上次触发 ts

function scrapeNowInCooldown(userId, nowMs) {
  const last = scrapeNowLastAt.get(String(userId));
  return last != null && nowMs - last < SCRAPE_NOW_COOLDOWN_MS;
}

function scrapeNowMark(userId, nowMs) {
  if (scrapeNowLastAt.size >= 1000) {
    const cutoff = nowMs - SCRAPE_NOW_COOLDOWN_MS;
    for (const [k, ts] of scrapeNowLastAt) {
      if (ts < cutoff) scrapeNowLastAt.delete(k);
    }
  }
  scrapeNowLastAt.set(String(userId), nowMs);
}

// 测试专用:清空立即采集防重状态(模块级 Map 会跨用例残留,单测需隔离;生产代码不得调用)
export function __resetScrapeNowCooldownForTest() {
  scrapeNowLastAt.clear();
}

// ============ 企微二期 P0-3:添加/移除酒店(多轮会话 + 二次确认) ============
// 多轮状态机(设计文档 §5.1):
// - 群维度 groupSession(key=botId:chatid)与单聊 singleSession 同构:{ action, rows, pendingAction, ts }
//   - action: 'hotel_add'|'hotel_remove' —— 列表待选序号状态,rows=候选/名下列表
//   - pendingAction: { type, userId, hotelId, hotelName } —— 待确认的删除动作
// - 消费优先级:「确认」执行 pendingAction →「取消」丢弃 → 纯序号按 action 消费 → 其余消息静默覆盖
// - 群内序号/确认仅限发起人(identity.userId === 状态.userId),防他人代操作他人账号
const GROUP_SESSION_TTL_MS = 30 * 60 * 1000;
const groupSession = new Map(); // botId:chatid → { action, actionUserId, rows, pendingAction, ts }

function takeGroupSession(botId, chatid) {
  const key = `${botId}:${chatid}`;
  const s = groupSession.get(key);
  if (!s) return null;
  if (Date.now() - s.ts > GROUP_SESSION_TTL_MS) {
    groupSession.delete(key);
    return null;
  }
  return s;
}

function rememberGroupSession(botId, chatid, data) {
  if (groupSession.size >= 1000) {
    const cutoff = Date.now() - GROUP_SESSION_TTL_MS;
    for (const [k, s] of groupSession) {
      if (Date.now() - s.ts > cutoff) groupSession.delete(k);
    }
  }
  groupSession.set(`${botId}:${chatid}`, { ts: Date.now(), ...data });
}

// 测试专用:清空群多轮会话状态(单测隔离;生产代码不得调用)
export function __resetGroupSessionForTest() {
  groupSession.clear();
}

// 指令后缀关键词剥离:「添加酒店 全季 平顶山」→「全季 平顶山」
// 按别名长度降序匹配前缀,避免「添加酒店」被「加酒店」抢先截断出错误词
function stripIntentKeyword(text, intentKey) {
  const it = getIntent(intentKey);
  if (!it) return '';
  const t = String(text || '').trim();
  const words = [...(it.aliases || []), it.usage, it.label]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const w of words) {
    if (t.startsWith(w)) {
      return t.slice(w.length).replace(/^[\s@，,、:：]+/, '').trim();
    }
  }
  return '';
}

// 搜索结果列表渲染(多轮第②步):序号 + 店名/品牌/城市/低价
function fmtHotelAddSearchList(r, kw) {
  if (!r) return '暂不支持该指令。';
  if (!r.ok) {
    if (r.error === 'missing_keyword') return '请带上品牌或店名关键词，如：添加酒店 全季';
    if (r.error === 'no_result') {
      return `在【${r.city || '默认城市'}】未搜到“${r.keyword || kw}”。\n试试更准确的品牌词，或到 App「添加酒店」选择城市后搜索。`;
    }
    return '酒店搜索暂时不可用，请稍后再试。';
  }
  const lines = [`🔍 **搜索“${kw}”结果**（城市：${r.city || '默认'}，前 ${r.rows.length} 条）`];
  r.rows.forEach((row, i) => {
    const brand = row.brand ? ` · ${row.brand}` : '';
    const price = row.price != null ? ` ｜ ¥${Math.round(row.price)}起` : '';
    lines.push(`${i + 1}. ${row.name}${brand} · ${row.city || ''}${price}`);
  });
  lines.push('', '💡 回复序号添加到你的账号（受套餐店数上限），回复「取消」放弃');
  return truncateLines(lines.join('\n'));
}

// 添加回执渲染(多轮第③步或直接带词命中后)
// 携程店添加时无坐标 → 自动圈空：回执预告首采后自动补圈，不再沉默；
// 非 ctrip 无竞对（跨品牌门未开/无候选）→ 引导 App 手动圈选。
export function fmtHotelAddResult(r) {
  if (!r) return '暂不支持该指令。';
  if (r.ok) {
    const lines = [`✅ **已添加「${r.hotelName}」到你的账号**`];
    lines.push('首次采集进行中，1-3 分钟后发送「价格」可查看。');
    if (r.competitorCount > 0) {
      lines.push(`已自动匹配 ${r.competitorCount} 家周边竞对，发送「竞对」可比价。`);
    } else if (String(r.providerId || '') === 'ctrip') {
      lines.push('首次采集完成后自动匹配周边竞对（锦江、华住品牌），届时发送「竞对」可比价。');
    } else {
      lines.push('周边暂未匹配到竞对，可在 App 竞争圈页手动圈选。');
    }
    lines.push('后续可在 App「我的 → 监控酒店」管理。');
    return truncateLines(lines.join('\n'));
  }
  if (r.error === 'limit') {
    return `⚠️ 当前套餐最多监控 ${r.hotelLimit} 家酒店。\n升级套餐可增加店数，或先发「移除酒店」腾出名额。`;
  }
  if (r.error === 'duplicate') return `「${r.hotelName}」已在你的监控列表中，无需重复添加。`;
  if (r.error === 'test_hotel') return '该酒店为测试数据，无法添加。';
  if (r.error === 'user_not_found') return '账号状态异常，请稍后再试。';
  if (r.error === 'missing_info') return '酒店信息不全，无法添加，请到 App 操作。';
  return '添加失败，请稍后再试。';
}

// 移除确认文案(多轮第③步)
function fmtHotelRemoveConfirm(hotelName) {
  return truncateLines([
    `⚠️ **确认移除「${hotelName}」？**`,
    '移除后将停止该店的采集、告警与播报。',
    '',
    '回复「确认」执行移除；回复「取消」或其他任意消息放弃。',
  ].join('\n'));
}

// 移除回执渲染
function fmtHotelRemoveResult(r, hotelName, inGroup) {
  if (!r) return '暂不支持该指令。';
  if (r.ok) {
    const lines = [`✅ **已移除「${r.hotelName || hotelName}」**`];
    if (inGroup) {
      lines.push('该店在本群的绑定不会自动解绑；如不再需要群通知，请群主发送「解绑」。');
    }
    return truncateLines(lines.join('\n'));
  }
  if (r.error === 'not_found') return '未找到该门店的监控记录，可能已被移除。';
  if (r.error === 'user_not_found') return '账号状态异常，请稍后再试。';
  return '移除失败，请稍后再试。';
}

// 群内名下酒店列表(多轮第②步,供序号选择移除)
function fmtHotelRemovePickList(rows) {
  const lines = ['**🗑️ 选择要移除的门店**'];
  rows.forEach((h, i) => {
    lines.push(`${i + 1}. ${h.hotelName || h.hotelId}`);
  });
  lines.push('', '💡 回复序号进入移除确认，回复「取消」放弃');
  return truncateLines(lines.join('\n'));
}

// ---- 企微二期 P0-4:竞争圈增删文案 ----
// 操作对象是 MonitorList.competitorHotels 配置圈(整体覆盖式写入,同 H5 PUT);
// 「竞对」比价视图渲染的是 nearby 采集快照,两者序号不通用,故增删流程单独列表。

// 前置门文案(cur = deps.getMonitorCompetitors 返回值):不可操作时返回文案,可操作返回 null
function fmtCompetitorGate(cur) {
  if (!cur) return '暂不支持该指令。';
  if (!cur.ok) {
    if (cur.error === 'not_found') return '未找到该门店的监控记录，可能已被移除。';
    if (cur.error === 'user_not_found') return '账号状态异常，请稍后再试。';
    return '查询竞争圈失败，请稍后再试。';
  }
  if (!cur.canAdjustNow && cur.nextAdjustAt) {
    const remainDays = Math.max(1, Math.ceil((new Date(cur.nextAdjustAt).getTime() - Date.now()) / 86400000));
    return `⏳ 竞争圈每店每 ${cur.cooldownDays} 天仅可调整 1 次，${remainDays} 天后可再修改。`;
  }
  return null;
}

// 添加竞对搜索列表(多轮第②步):目标店 + 当前圈名额 + 候选
function fmtCompetitorAddSearchList(r, kw, cur, hotelName, providerLabel = '') {
  if (!r) return '暂不支持该指令。';
  const tag = providerLabel ? `【${providerLabel}】` : '';
  if (!r.ok) {
    if (r.error === 'missing_keyword') return '请带上品牌或店名关键词，如：添加竞对 全季';
    if (r.error === 'no_result') {
      if (providerLabel) {
        return `在【${r.city || '默认城市'}】${providerLabel}渠道未搜到“${r.keyword || kw}”。\n💡 若该店属于其他渠道，请尝试更换关键词，如「添加竞对 携程 ${r.keyword || kw}」或到 App 选择。`;
      }
      return `在【${r.city || '默认城市'}】未搜到“${r.keyword || kw}”。\n💡 若该店属于亚朵、如家或其他单体品牌，请回复「添加竞对 携程 ${r.keyword || kw}」搜索携程渠道；或到 App 选择候选。`;
    }
    return '酒店搜索暂时不可用，请稍后再试。';
  }
  const lines = [
    `🔍 **${tag}搜索“${kw}”结果**（将加入「${hotelName}」的竞争圈）`,
    `当前竞争圈：${cur.rows.length}/${cur.competitorLimit} 家`,
  ];
  r.rows.forEach((row, i) => {
    const brand = row.brand ? ` · ${row.brand}` : '';
    const price = row.price != null ? ` ｜ ¥${Math.round(row.price)}起` : '';
    lines.push(`${i + 1}. ${row.name}${brand} · ${row.city || ''}${price}`);
  });
  lines.push('', '💡 回复序号加入竞争圈，回复「取消」放弃');
  return truncateLines(lines.join('\n'));
}

// 添加竞对回执(r = deps.updateCompetitors 返回值)
function fmtCompetitorAddResult(r, selectedName, hotelName) {
  if (!r) return '暂不支持该指令。';
  if (r.ok) {
    const lines = [`✅ **已将「${selectedName}」加入「${hotelName}」的竞争圈**`];
    lines.push(`当前竞争圈：${r.rows.length}/${r.competitorLimit} 家`);
    if (r.cooldownDays > 0) lines.push(`下次调整：${r.cooldownDays} 天后（每店每 ${r.cooldownDays} 天可调整 1 次）`);
    lines.push('发送「竞对」可比价。');
    return truncateLines(lines.join('\n'));
  }
  if (r.code === 'competitor_cooldown' || r.code === 'competitor_limit' || r.code === 'cross_brand_not_allowed') {
    return `⚠️ ${r.error}`;
  }
  if (r.error === 'not_found') return '未找到该门店的监控记录，可能已被移除。';
  if (r.error === 'user_not_found') return '账号状态异常，请稍后再试。';
  return '加入失败，请稍后再试。';
}

// 多序号解析（候选挑选流）：「1 3」「1,3」「1、3」→ [1,3]；非法/空 → null。
// 仅在 action=competitor_add_pick 的会话里使用，不影响既有单序号下钻。
function splitPickNumbers(text) {
  const t = String(text || '').replace(/[，,、\s]+/g, ' ').trim();
  if (!t) return null;
  const parts = t.split(' ').filter(Boolean);
  if (!parts.length || parts.length > 10) return null;
  const nums = [];
  for (const p of parts) {
    if (!/^\d{1,2}$/.test(p)) return null;
    const n = Number(p);
    if (n < 1 || n > 30) return null;
    if (!nums.includes(n)) nums.push(n);
  }
  return nums.length ? nums : null;
}

// 距离文案：米 → 「350m」；千米 → 「1.2km」；缺失 → ''
function pickDistText(distance) {
  if (distance == null) return '';
  const m = Number(distance);
  if (!Number.isFinite(m) || m < 0) return '';
  return m >= 1000 ? ` · 距离 ${(m / 1000).toFixed(1)}km` : ' · 距离 1km 内';
}

// 候选挑选列表（裸发「添加竞对」）：分集团分组 + 连续序号 + 距离 + 多选提示
function fmtCompetitorPickList(candidates, cur, hotelName) {
  if (!candidates?.ok) {
    if (candidates?.error === 'not_found') return '未找到该门店的监控记录，可能已被移除。';
    if (candidates?.error === 'user_not_found') return '账号状态异常，请稍后再试。';
    return '候选查询失败，请稍后再试。';
  }
  const rows = candidates.rows || [];
  if (!rows.length) {
    if (!candidates.hasGeo) {
      return truncateLines([
        `⏳ 「${hotelName}」还没有坐标，候选需等首次采集完成后自动生成。`,
        '届时发「添加竞对」即可从周边候选圈选；也可直接发「添加竞对 关键词」搜索添加。',
        '💡 也可发送位置消息，或报最近一家华住系酒店名（如「附近 全季××店」）查周边。',
      ].join('\n'));
    }
    return truncateLines([
      `🔍 「${hotelName}」周边 10km 暂无候选酒店。`,
      '可直接发「添加竞对 关键词」搜索指定门店加入。',
      '💡 搜店名不便时，可发位置消息或报最近一家华住系酒店名查周边候选。',
    ].join('\n'));
  }
  // 已在圈内的候选行标灰提示，不可选也不占“新增名额”语义
  const inCircle = new Set((cur?.rows || []).map((c) => String(c.hotelId)));
  const byProvider = new Map();
  for (const row of rows) {
    const pid = String(row.providerId || '');
    if (!byProvider.has(pid)) byProvider.set(pid, []);
    byProvider.get(pid).push(row);
  }
  const lines = [`👥 **「${hotelName}」周边候选**（已选 ${cur?.rows?.length || 0}/${cur?.competitorLimit || '?'} 家）`];
  let seq = 0;
  for (const [pid, group] of byProvider) {
    const label = { huazhu: '华住', jinjiang: '锦江', ctrip: '携程' }[pid] || pid;
    lines.push(`**${label}（${group.length} 家）**`);
    for (const row of group) {
      seq += 1;
      const brand = row.brand ? ` · ${row.brand}` : '';
      const dist = pickDistText(row.distance);
      const tagged = inCircle.has(String(row.hotelId)) ? '（已在竞争圈）' : '';
      lines.push(`${seq}. ${row.name}${brand}${dist}${tagged}`);
    }
  }
  lines.push('', `💡 回复序号加入（可多选，如「1 3」），回复「取消」放弃`);
  return truncateLines(lines.join('\n'));
}

// 候选挑选写后回执：新增列表 + 跳过/截断提示
function fmtCompetitorPickResult(r, addedNames, hotelName, skippedIn, truncatedCount) {
  if (!r) return '暂不支持该指令。';
  if (!r.ok) {
    if (r.code === 'competitor_cooldown' || r.code === 'competitor_limit' || r.code === 'cross_brand_not_allowed') {
      return `⚠️ ${r.error}`;
    }
    if (r.error === 'not_found') return '未找到该门店的监控记录，可能已被移除。';
    if (r.error === 'user_not_found') return '账号状态异常，请稍后再试。';
    return '加入失败，请稍后再试。';
  }
  const lines = [`✅ **已将 ${addedNames.length} 家酒店加入「${hotelName}」的竞争圈**`];
  for (const n of addedNames.slice(0, 8)) lines.push(`· ${n}`);
  if (addedNames.length > 8) lines.push(`· …等共 ${addedNames.length} 家`);
  if (skippedIn > 0) lines.push(`ℹ️ ${skippedIn} 家已在竞争圈中，自动跳过。`);
  if (truncatedCount > 0) lines.push(`⚠️ 超出名额限制，按选择顺序保留了前 ${addedNames.length} 家，其余 ${truncatedCount} 家未加入。`);
  lines.push(`当前竞争圈：${r.rows.length}/${r.competitorLimit} 家`);
  if (r.cooldownDays > 0) lines.push(`下次调整：${r.cooldownDays} 天后（每店每 ${r.cooldownDays} 天可调整 1 次）`);
  lines.push('发送「竞对」可比价。');
  return truncateLines(lines.join('\n'));
}

// 移除竞对列表(多轮第②步)
function fmtCompetitorRemovePickList(cur, hotelName) {
  const lines = [`**🗑️ 选择要移除的竞对**（「${hotelName}」当前 ${cur.rows.length}/${cur.competitorLimit} 家）`];
  cur.rows.forEach((c) => {
    const brand = c.brand ? ` · ${c.brand}` : '';
    const dist = c.distance != null ? ` · ${(c.distance / 1000).toFixed(1)}km` : '';
    lines.push(`${c.idx}. ${c.name}${brand}${dist}`);
  });
  lines.push('', '💡 回复序号进入移除确认，回复「取消」放弃');
  return truncateLines(lines.join('\n'));
}

// 移除竞对确认文案(多轮第③步)
function fmtCompetitorRemoveConfirm(compName, hotelName) {
  return truncateLines([
    `⚠️ **确认从「${hotelName}」的竞争圈移除「${compName}」？**`,
    '移除后比价与告警将不再包含该对手。',
    '',
    '回复「确认」执行移除；回复「取消」或其他任意消息放弃。',
  ].join('\n'));
}

// 移除竞对回执(r = deps.updateCompetitors 返回值)
function fmtCompetitorRemoveResult(r, compName, hotelName) {
  if (!r) return '暂不支持该指令。';
  if (r.ok) {
    const lines = [`✅ **已从「${hotelName}」的竞争圈移除「${compName}」**`];
    lines.push(`当前竞争圈：${r.rows.length}/${r.competitorLimit} 家`);
    if (r.cooldownDays > 0) lines.push(`下次调整：${r.cooldownDays} 天后（每店每 ${r.cooldownDays} 天可调整 1 次）`);
    return truncateLines(lines.join('\n'));
  }
  if (r.code === 'competitor_cooldown' || r.code === 'competitor_limit' || r.code === 'cross_brand_not_allowed') {
    return `⚠️ ${r.error}`;
  }
  if (r.error === 'not_found') return '未找到该门店的监控记录，可能已被移除。';
  if (r.error === 'user_not_found') return '账号状态异常，请稍后再试。';
  return '移除失败，请稍后再试。';
}

// 企微二期 P0:立即采集回执渲染。r = deps.triggerScrapeNow 返回值。
function fmtScrapeNowBlock(r, hotelName) {
  if (!r) return '暂不支持该指令。';
  if (r.ok) {
    const lines = [`⚡ **已触发采集：${hotelName}**`, '结果将在 1-3 分钟内更新，稍后发送「价格」可查看最新数据'];
    lines.push(r.limit > 0 ? `今日剩余立即采集：${r.remaining}/${r.limit} 次` : '今日剩余立即采集：不限');
    return truncateLines(lines.join('\n'));
  }
  if (r.error === 'quota_exhausted') {
    const hint = r.planCode === 'free' ? '升级专业版可解锁更多次数' : '升级连锁版可解锁更多次数';
    return `⚠️ 今日立即采集次数已用完（${r.limit} 次/日）。${hint}，明天 0 点重置。`;
  }
  if (r.error === 'hotel_not_found') return '未找到该门店的监控记录，请确认门店仍在监控中。';
  return '采集触发失败，请稍后再试。';
}

// 数据缺失时的统一话术:不让用户面对空白
function noData(icon, title, hotel, reason = '可能尚未采集数据') {
  return `${icon} ${title}${hotel ? ` · ${hotel}` : ''}\n暂无数据（${reason}）。`;
}

// 携程店查询死态引导（方案 A，2026-10-25 用户拍板）：
// LP酒店真实死态——用户从未绑定携程、无机器人身份（推码不可达）、调度门静默跳过，
// 查询永远「暂无数据」不提根因。此处在查询回执上追加一行根因，让用户第一次查就撞见答案。
// 口径：仅携程店 + 查询类意图；会话 active 或非携程店零开销（不查库、不改文案）。
const CTRIP_QUERY_INTENTS = new Set(['overview', 'price', 'future', 'stock', 'advice', 'competitor']);

function isCtripHotelId(hotelId) {
  return String(hotelId || '').startsWith('ctrip:');
}

// 返回提示文案（无需追加则返回 ''）。deps 缺 getCtripSessionStatus 时静默返回 ''（不阻塞主流程）
async function ctripQueryHint(deps, userId, hotelId, intent) {
  if (!isCtripHotelId(hotelId)) return '';
  if (!CTRIP_QUERY_INTENTS.has(intent)) return '';
  if (typeof deps.getCtripSessionStatus !== 'function') return '';
  let status = null;
  try {
    status = await deps.getCtripSessionStatus(userId);
  } catch (e) {
    console.error('[aibot] 携程会话状态查询失败:', e?.message || e);
    return '';
  }
  const state = String(status?.status || '');
  if (state === 'active') return '';
  // 免密链接（2026-10-27）：点「查看绑定状态」直接落地绑定页，不再回登录页
  const linkOpts = { label: '查看绑定状态', path: '/ctrip-binding', userId };
  if (state) {
    return appendH5Link('\n\n🔑 携程渠道提示：该店携程登录已过期，数据暂停更新。\n回复「采集」重新扫码，成功后自动恢复采集。', linkOpts);
  }
  return appendH5Link('\n\n🔑 携程渠道提示：该店尚未完成扫码绑定，无法采集。\n回复「采集」推送绑定二维码，或到 App「我的 → 携程账号绑定」发起。', linkOpts);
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
    // gapPrice 是金额差（¥）；旧代码把 gapVsNearby 百分比当金额展示，会报错「便宜 ¥16」实际是 16%
    const gapPrice = basis.gapPrice;
    if (gapPrice != null) {
      lines.push(gapPrice < 0
        ? `你的价格比周围对手便宜 ¥${Math.round(Math.abs(gapPrice))}`
        : gapPrice > 0
          ? `你的价格比周围对手贵 ¥${Math.round(gapPrice)}`
          : '你的价格和周围对手持平');
    } else {
      const gap = basis.gapVsNearby;
      if (gap != null) {
        lines.push(gap < 0
          ? `你的价格比周围对手便宜约 ${Math.round(Math.abs(gap))}%`
          : gap > 0
            ? `你的价格比周围对手贵约 ${Math.round(gap)}%`
            : '你的价格和周围对手持平');
      }
    }
  }
  if (signals.includes('volatility') && basis.volatility != null) {
    lines.push(basis.volatility >= 15 ? '最近价格变动比较大，建议按天盯' : '最近价格很稳，不用天天调');
  }
  if (basis.weekendPremium != null && basis.weekendPremium >= 15) {
    lines.push(`未来周末均价相比平日有约 ${Math.round(basis.weekendPremium)}% 的溢价需求`);
  }
  if (basis.futureDelta != null && Math.abs(basis.futureDelta) >= 10) {
    lines.push(basis.futureDelta > 0
      ? `未来几天远期预订价格整体看涨（约 +${Math.round(basis.futureDelta)}%）`
      : `未来几天远期预订价格整体走低（约 ${Math.round(basis.futureDelta)}%）`);
  }
  // —— 新信号翻译（2026-10-19）：新决策分支（防价格战/旺日提价/乘势保价等）的触发依据 ——
  if (signals.includes('marketCooling') && basis.marketTrendPct != null) {
    lines.push(`对手最近在集体降价（约 ${Math.round(Math.abs(basis.marketTrendPct))}%）`);
  }
  if (signals.includes('marketWarming') && basis.marketTrendPct != null) {
    lines.push(`对手最近在集体涨价（约 +${Math.round(basis.marketTrendPct)}%）`);
  }
  if (signals.includes('selfHigh') && basis.selfPercentile != null) {
    lines.push(`你的价格挂在自己近一月的高位（第 ${Math.round(basis.selfPercentile)} 个百分位）`);
  }
  if (signals.includes('selfLow') && basis.selfPercentile != null) {
    lines.push(`你的价格在近一月的低位（第 ${Math.round(basis.selfPercentile)} 个百分位）`);
  }
  if (signals.includes('allUndercut') && basis.undercutCount != null) {
    lines.push(`圈内 ${Math.round(basis.undercutCount)} 家对手全部比你便宜`);
  } else if (signals.includes('undercut') && basis.undercutCount != null) {
    lines.push(`圈内 ${Math.round(basis.undercutCount)} 家对手比你便宜`);
  }
  if (signals.includes('dowPeak')) {
    lines.push('今天或明天是你店里的旺日，历史均价明显偏高');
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

  const isLlmAdvice = a?.llmMeta?.used === true;

  // 竞对数据基准行：配置几家、本轮真实采到几家。
  // 缺失的竞对不能当成持平，也不能拿旧数据冒充本轮。
  const cov = a?.basis?.competitorCoverage || null;
  const coverageLine = (() => {
    if (!cov || !Number.isFinite(Number(cov.configured)) || Number(cov.configured) <= 0) return '';
    const configured = Number(cov.configured);
    const success = Number(cov.success) || 0;
    const missing = configured - success;
    if (missing <= 0) return `🔍 竞对：配置 ${configured} 家，本轮全部采到`;
    const missingNames = (Array.isArray(cov.missing) ? cov.missing : [])
      .map((m) => m?.hotelName || '')
      .filter(Boolean)
      .slice(0, 2)
      .join('、');
    return `🔍 竞对：配置 ${configured} 家，本轮采到 ${success} 家${missingNames ? `（${missingNames}未取到）` : `，${missing} 家未取到`}`;
  })();

  // -------------------------------------------------------------
  // 分流 A：AI 收益分析卡片（付费 / 配额体验专享，决策清单体）
  // -------------------------------------------------------------
  if (isLlmAdvice) {
    const actionData = a?.actionData || {};
    const steps = Array.isArray(actionData?.steps) ? actionData.steps : [];
    const watch = actionData?.watch || '';

    // 执行清单（结构化要点）：steps 存在时用它；action 全文另行展示，两者互补不替代
    const actionText = stripAdvicePrefix(a.action) || '';
    // v6 起 steps[].action 为受控枚举（up/down/hold），渲染前映射为中文，
    // 兼容旧数据（旧版可能直接写中文描述）。
    const stepActionText = (v) => {
      const s = String(v || '').trim();
      if (!s) return '调整';
      const map = { up: '提价', down: '降价', hold: '不动', hold_or_up: '稳价或小幅提价' };
      return map[s.toLowerCase()] || s;
    };
    const stepLines = steps.length
      ? steps.map((s, idx) => {
          const numIcon = ['①', '②', '③', '④'][idx] || `[${idx + 1}]`;
          const target = s.targetPrice != null ? ` → ¥${s.targetPrice}` : '';
          const cond = s.condition ? `（条件：${s.condition}）` : '';
          return `${numIcon} ${s.room || '房型'}：${stepActionText(s.action)}${target} ${cond}`.trim();
        })
      : [];

    const rules = adviceRuleLines(a);

    // 未来预测（第1层价格 + 第2层竞对反应）：把「接下来会怎样」摆到店长面前。
    // 需求/收益层恒为 null，不渲染任何编造指标。
    const forecastLines = (() => {
      const fc = a?.forecast || null;
      const lines = [];
      const rows = Array.isArray(fc?.price) ? fc.price.slice(0, 3) : [];
      for (const row of rows) {
        if (!row || row.mid == null) continue;
        const tag = row.source === 'calendar' ? ' · 日历价'
          : row.source === 'dow' ? ' · 历史周几规律'
            : row.source === 'trend' ? ' · 趋势外推'
              : '';
        lines.push(`- ${String(row.date || '').slice(5)} ${row.dowLabel || ''}：约 ¥${row.mid}（¥${row.low}~¥${row.high}）${tag}`);
      }
      const reaction = fc?.competitor;
      if (reaction && Number.isFinite(Number(reaction.followProbability))) {
        const pct = Math.round(Number(reaction.followProbability) * 100);
        const who = (Array.isArray(reaction.followers) ? reaction.followers : [])
          .map((f) => f?.name || '')
          .filter(Boolean)
          .slice(0, 2)
          .join('、');
        const move = reaction.direction === 'up' ? '涨' : '跌';
        lines.push(`- 你${reaction.direction === 'up' ? '提价' : '降价'}后${who ? `${who}等竞对` : '竞对'}跟${move}概率约 ${pct}%`);
      }
      return lines;
    })();

    return truncateLines([
      `**🤖 AI 收益分析** · ${hotel || '本店'}`,
      `**📌 核心裁决**：${a.summary || '今日整体稳价观察'}`,
      '',
      '**▍为什么**',
      `- 走势：${a.trend || '价格平稳'}`,
      `- 客情：${a.inventory || '房态平稳'}`,
      ...(rules.length ? rules.slice(0, 2).map((l) => `- 依据：${l}`) : []),
      '',
      '**▍今天怎么做**',
      ...stepLines,
      // action 是含四要素的完整执行指令；steps 只是要点清单，两者互补展示
      ...(actionText ? [stepLines.length ? '' : '', actionText] : []),
      ...(forecastLines.length ? ['', '**▍未来预测**', ...forecastLines] : []),
      ...(watch ? ['', `**▍观察哨**：${watch}`] : []),
      '',
      ...(coverageLine ? [coverageLine, ''] : []),
      a.generatedAt ? `（基于${relTime(a.generatedAt)}采集数据 · 深度推理生成）` : '（建议仅供参考）',
      '💡 这么做：按上面方向执行后，回复「竞对」验证对手是否跟进',
    ].join('\n'), 40);
  }

  // -------------------------------------------------------------
  // 分流 B：免费档「今日经营看板」（数据加厚版，规则多维触发 + 兼容经典段落）
  // -------------------------------------------------------------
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
    `**📊 今日经营看板** · ${hotel || '本店'}`,
    ...body,
    ...(insight.length ? ['', '**数据穿透**', ...insight.map((l) => `- ${l}`)] : []),
    ...(rules.length ? ['', '**为什么这么建议**', ...rules.map((l) => `- ${l}`)] : []),
    '',
    ...(coverageLine ? [coverageLine] : []),
    a.generatedAt ? `（基于${relTime(a.generatedAt)}的采集数据 · 规则引擎计算）` : '（建议仅供参考）',
    '💡 这么做：按上面方向执行后，回复「竞对」验证对手是否跟进',
    '',
    '─────────────────',
    '💡 想看具体调到多少钱、几点前完成、对手会不会跟价？',
    '👉 升级专业版解锁「AI 收益分析」（含免费体验配额）',
  ].join('\n'), 28);
}

// 建议复盘:过去 30 天建议的方向命中率统计(buildAdviceScorecard 的人话渲染)。
// 命中/未命中都如实展示——建议可验证是这套系统的信任基石。
function fmtScorecardBlock(sc, binding) {
  const hotel = binding?.hotelName || sc?.hotelName || '';
  if (!sc || !sc.reviewableDays) {
    return noData('📊', '建议复盘', hotel, '攒够 3 天以上的建议后，回复「复盘」看方向命中率');
  }
  const dirText = { up: '提价', down: '降价', hold: '稳价', hold_or_up: '顶价' };
  const dirLines = Object.entries(sc.byDirection || {})
    .filter(([, v]) => v && v.total > 0)
    .map(([k, v]) => `- ${dirText[k] || k}：${v.hits}/${v.total} 次方向对`);
  const missLines = (sc.recentMisses || []).slice(0, 3)
    .map((m) => `- ${m.date} 建议${dirText[m.direction] || m.direction}，后来${
      m.changePct > 0 ? `涨了 ${m.changePct}%` : m.changePct < 0 ? `跌了 ${Math.abs(m.changePct)}%` : '价格没动'
    }`);
  return truncateLines([
    `**📊 建议复盘** · ${hotel}`,
    `- 过去 ${sc.windowDays} 天：${sc.totalAdviceDays} 天有建议，${sc.reviewableDays} 天可回看`,
    `- 方向命中率：${sc.hits}/${sc.reviewableDays}（${sc.hitRate}%）`,
    ...(dirLines.length ? ['', '**分方向**', ...dirLines] : []),
    ...(missLines.length ? ['', '**最近没说准的**', ...missLines] : []),
    '',
    '（口径：建议后 3 天内价格走势与建议方向一致算对）',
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

    // 企微二期 P0-3:多轮状态消费(确认/取消/序号)优先于指令解析。
    // 「确认/取消」仅在有 pendingAction 时被消费,否则按普通文本走意图解析(§5.1)。
    // 群维度状态下序号/确认仅限发起人,防他人代操作他人账号;
    // 其余 @机器人 消息静默覆盖悬挂状态(防悬挂,群内闲聊不@不会进本函数)。
    const gSess = takeGroupSession(frameInfo.botId, body.chatid);
    if (gSess && (gSess.pendingAction || gSess.action)) {
      const bare = text.replace(/\s+/g, '');
      let senderUserId = null;
      const senderFromUserid = body.from?.userid || '';
      if (senderFromUserid && typeof deps.findIdentity === 'function') {
        try {
          const sid = await deps.findIdentity(frameInfo.botId, senderFromUserid);
          if (sid?.status === 'active') senderUserId = sid.userId;
        } catch { /* 身份查询失败按非发起人处理 */ }
      }
      const stateOwner = gSess.pendingAction?.userId || gSess.actionUserId;
      const isOwner = senderUserId != null && String(senderUserId) === String(stateOwner);
      if (gSess.pendingAction && /^(确认|确定)$/.test(bare)) {
        if (!isOwner) {
          return { kind: 'reply', content: '仅操作发起人可确认，其余成员发送指令不影响该操作。' };
        }
        const pa = gSess.pendingAction;
        gSess.pendingAction = null;
        if (pa.type === 'competitor_remove') {
          const r = typeof deps.updateCompetitors === 'function'
            ? await deps.updateCompetitors(pa.userId, pa.hotelId, pa.remainingRows || []) : null;
          return { kind: 'reply', content: fmtCompetitorRemoveResult(r, pa.competitorName, pa.hotelName) };
        }
        const r = typeof deps.removeMonitorHotel === 'function'
          ? await deps.removeMonitorHotel(pa.userId, pa.hotelId) : null;
        return { kind: 'reply', content: fmtHotelRemoveResult(r, pa.hotelName, true) };
      }
      if (gSess.pendingAction && /^(取消|算了)$/.test(bare)) {
        if (!isOwner) {
          return { kind: 'reply', content: '仅操作发起人可取消。' };
        }
        gSess.pendingAction = null;
        return { kind: 'reply', content: '已取消，未做任何改动。' };
      }
      const gDrill = splitDrillNumber(text);
      if (gSess.action === 'competitor_add_pick') {
        // 候选挑选多选消费：必须在 splitDrillNumber 之前拦截（「1 3」会被误拆成单序号+功能词）
        if (!isOwner) {
          return { kind: 'reply', content: '该操作由其他成员发起，仅发起人可选择序号；或重新发送指令发起自己的操作。' };
        }
        const canceled = /^(取消|算了)$/.test((text || '').replace(/\s+/g, ''));
        if (canceled) {
          gSess.action = null;
          return { kind: 'reply', content: '已取消，未做任何改动。' };
        }
        const nums = splitPickNumbers(text);
        if (!nums) {
          return { kind: 'reply', content: '请回复序号选择候选（可多选，如「1 3」），或回复「取消」放弃。' };
        }
        const outOfRange = nums.filter((n) => n > gSess.rows.length);
        if (outOfRange.length) {
          return { kind: 'reply', content: `序号超出范围（共 ${gSess.rows.length} 项），回复「取消」放弃。` };
        }
        const existingRows = gSess.competitorRows || [];
        const existingIds = new Set(existingRows.map((c) => String(c.hotelId)));
        const limit = Number(gSess.competitorLimit) || existingRows.length + nums.length;
        const inCircleNames = [];
        const pickedRows = [];
        for (const n of nums) {
          const row = gSess.rows[n - 1];
          if (existingIds.has(String(row.hotelId))) {
            inCircleNames.push(row.name);
            continue;
          }
          if (pickedRows.length + existingRows.length >= limit) continue;
          pickedRows.push(row);
        }
        if (!pickedRows.length) {
          const reason = inCircleNames.length
            ? `所选酒店已在竞争圈中，无需重复添加（${inCircleNames.join('、')}）。`
            : '所选序号无可新增的候选（可能已超出名额）。';
          return { kind: 'reply', content: reason };
        }
        gSess.action = null;
        const truncatedCount = nums.length - pickedRows.length - inCircleNames.length;
        const r = typeof deps.updateCompetitors === 'function'
          ? await deps.updateCompetitors(gSess.actionUserId, gSess.targetHotelId, [...existingRows, ...pickedRows]) : null;
        return { kind: 'reply', content: fmtCompetitorPickResult(r, pickedRows.map((x) => x.name), gSess.targetHotelName, inCircleNames.length, truncatedCount > 0 ? truncatedCount : 0) };
      }
      if (gSess.action === 'competitor_add_kw') {
        if (!isOwner) {
          return { kind: 'reply', content: '该操作由其他成员发起，仅发起人可输入关键词；或重新发送指令发起自己的操作。' };
        }
        const canceled = /^(取消|算了)$/.test((text || '').replace(/\s+/g, ''));
        if (canceled) {
          gSess.action = null;
          return { kind: 'reply', content: '已取消，未做任何改动。' };
        }
        const kw = text.trim();
        if (!kw) return { kind: 'reply', content: '请输入分店名称或关键词进行搜索：' };
        if (typeof deps.searchHotelRows !== 'function') {
          return { kind: 'reply', content: '搜索服务暂不可用，请稍后再试。' };
        }
        const r = await deps.searchHotelRows(gSess.actionUserId, kw, gSess.targetHotelId, gSess.providerId);
        if (r?.ok) {
          rememberGroupSession(frameInfo.botId, chatid, {
            action: 'competitor_add',
            actionUserId: gSess.actionUserId,
            rows: r.rows,
            pendingAction: null,
            targetHotelId: gSess.targetHotelId,
            targetHotelName: gSess.targetHotelName,
            competitorRows: gSess.competitorRows,
            providerLabel: gSess.providerLabel,
          });
        }
        return {
          kind: 'reply',
          content: fmtCompetitorAddSearchList(r, kw, { rows: gSess.competitorRows || [], competitorLimit: gSess.competitorLimit || 3 }, gSess.targetHotelName, gSess.providerLabel),
        };
      }
      if (gDrill && gSess.action) {
        if (!isOwner) {
          return { kind: 'reply', content: '该操作由其他成员发起，仅发起人可选择序号；或重新发送指令发起自己的操作。' };
        }
        const idx = gDrill.n - 1;
        if (idx >= gSess.rows.length) {
          return { kind: 'reply', content: `序号超出范围（共 ${gSess.rows.length} 项），回复「取消」放弃。` };
        }
        if (gSess.action === 'hotel_add') {
          const row = gSess.rows[idx];
          gSess.action = null;
          const r = typeof deps.addMonitorHotel === 'function'
            ? await deps.addMonitorHotel(gSess.actionUserId, row) : null;
          return { kind: 'reply', content: fmtHotelAddResult(r) };
        }
        if (gSess.action === 'hotel_remove') {
          const h = gSess.rows[idx];
          gSess.action = null;
          gSess.pendingAction = { type: 'hotel_remove', userId: gSess.actionUserId, hotelId: h.hotelId, hotelName: h.hotelName || h.hotelId };
          return { kind: 'reply', content: fmtHotelRemoveConfirm(h.hotelName || h.hotelId) };
        }
        if (gSess.action === 'competitor_add') {
          const row = gSess.rows[idx];
          const existingRows = gSess.competitorRows || [];
          gSess.action = null;
          if (existingRows.some((c) => String(c.hotelId) === String(row.hotelId))) {
            return { kind: 'reply', content: `「${row.name}」已在「${gSess.targetHotelName}」的竞争圈中，无需重复添加。` };
          }
          const r = typeof deps.updateCompetitors === 'function'
            ? await deps.updateCompetitors(gSess.actionUserId, gSess.targetHotelId, [...existingRows, row]) : null;
          return { kind: 'reply', content: fmtCompetitorAddResult(r, row.name, gSess.targetHotelName) };
        }
        if (gSess.action === 'competitor_remove') {
          const c = gSess.rows[idx];
          gSess.action = null;
          const remainingRows = gSess.rows.filter((x) => String(x.hotelId) !== String(c.hotelId));
          gSess.pendingAction = {
            type: 'competitor_remove',
            userId: gSess.actionUserId,
            hotelId: gSess.targetHotelId,
            hotelName: gSess.targetHotelName,
            competitorHotelId: c.hotelId,
            competitorName: c.name,
            remainingRows,
          };
          return { kind: 'reply', content: fmtCompetitorRemoveConfirm(c.name, gSess.targetHotelName) };
        }
      }
      // 其余消息:静默覆盖悬挂状态
      gSess.action = null;
      gSess.pendingAction = null;
    }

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

    // 携程店查询死态引导（方案 A）：switch 前算一次，查询类 case 追加；
    // 非携程店/非查询意图/会话 active → hint 为空，零开销。
    const ctripHint = await ctripQueryHint(deps, binding.userId, binding.hotelId, cmd);

    // 免密深链上下文（2026-10-27）：群内无单聊 openId，仅靠 userId 签专属凭证；
    // 这样群里点「查看完整建议报告」也能直接落地，不再跳登录页。
    const linkCtx = { hotelId: binding.hotelId, userId: binding.userId, openId: '' };

    switch (cmd) {
      case 'overview': {
        const o = typeof deps.getOverview === 'function' ? await deps.getOverview(binding.userId, binding.hotelId) : null;
        return { kind: 'reply', content: await appendIntentDetailLink(fmtOverviewBlock(o, binding) + ctripHint, 'overview', linkCtx) };
      }
      case 'price': {
        const p = await deps.getTodayPrice(binding.userId, binding.hotelId);
        return { kind: 'reply', content: fmtPriceBlock(p, binding, { minPrice: p?.prevMinPrice }) + ctripHint };
      }
      case 'future': {
        const days = slots.days || 7;
        const f = typeof deps.getFuturePrices === 'function' ? await deps.getFuturePrices(binding.userId, binding.hotelId, days) : null;
        return { kind: 'reply', content: fmtFutureBlock(f, binding, days) + ctripHint };
      }
      case 'stock': {
        const p = await deps.getTodayPrice(binding.userId, binding.hotelId);
        return { kind: 'reply', content: fmtStockBlock(p, binding) + ctripHint };
      }
      case 'advice': {
        const a = typeof deps.getAdvice === 'function' ? await deps.getAdvice(binding.userId, binding.hotelId) : null;
        return { kind: 'reply', content: await appendIntentDetailLink(fmtAdviceBlock(a, binding) + ctripHint, 'advice', linkCtx) };
      }
      case 'advice_review': {
        const sc = typeof deps.getAdviceScorecard === 'function'
          ? await deps.getAdviceScorecard(binding.userId, binding.hotelId)
          : null;
        return { kind: 'reply', content: await appendIntentDetailLink(fmtScorecardBlock(sc, binding), 'advice_review', linkCtx) };
      }
      case 'competitor': {
        const c = await deps.getCompetitorCompare(binding.userId, binding.hotelId);
        return { kind: 'reply', content: await appendIntentDetailLink(fmtCompetitorBlock(c, binding) + ctripHint, 'competitor', linkCtx) };
      }
      case 'alerts': {
        const alerts = await deps.getRecentAlerts(binding.userId, binding.hotelId, 5);
        return { kind: 'reply', content: await appendIntentDetailLink(fmtAlertsBlock(alerts, binding), 'alerts', linkCtx) };
      }
      case 'myhotels': {
        if (typeof deps.listUserHotels !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const hotels = await deps.listUserHotels(binding.userId);
        return { kind: 'reply', content: fmtMyHotels(hotels) };
      }
      case 'my_plan': {
        // 企微二期 P0:套餐/配额查询。群内需触发人已配对(有 identity),配额归属=触发人。
        const groupFromUserid = body.from?.userid || '';
        let planUserId = binding.userId;
        if (groupFromUserid && typeof deps.findIdentity === 'function') {
          const id = await deps.findIdentity(frameInfo.botId, groupFromUserid);
          if (!id) {
            return { kind: 'reply', content: [
              '**ℹ️ 查自己的套餐需先完成配对**',
              '企微私聊我发送「我的套餐」即可直接查询，无需配对引导。',
              '',
              '或在单聊完成配对后，群内发送「套餐」也能查。',
              '配对方法：App「我的 → 智能机器人」生成口令 → 企微私聊发给我。',
            ].join('\n') };
          }
          if (id.status === 'active') planUserId = id.userId;
        }
        if (typeof deps.getMyPlan !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const plan = await deps.getMyPlan(planUserId);
        return { kind: 'reply', content: fmtMyPlanBlock(plan) };
      }
      case 'scrape_now': {
        // 企微二期 P0:立即采集。配额记触发人(群内操作身份规则),需触发人已配对;采集对象=群当前门店。
        const groupFromUserid = body.from?.userid || '';
        let opUserId = null;
        if (groupFromUserid && typeof deps.findIdentity === 'function') {
          const id = await deps.findIdentity(frameInfo.botId, groupFromUserid);
          if (id?.status === 'active') opUserId = id.userId;
        }
        if (!opUserId) {
          return { kind: 'reply', content: [
            '**ℹ️ 群内采集需先完成配对**',
            '采集会计入你账号的套餐日配额，因此需要先确认你的身份。',
            '',
            '企微私聊我发送「采集」可直接触发（无需配对）；',
            '或在单聊完成配对后，群内发送「采集」也能触发。',
            '配对方法：App「我的 → 智能机器人」生成口令 → 企微私聊发给我。',
          ].join('\n') };
        }
        const nowMs = typeof deps.now === 'function' ? deps.now().getTime() : Date.now();
        if (scrapeNowInCooldown(opUserId, nowMs)) {
          return { kind: 'reply', content: '⏳ 刚触发过采集，请 1 分钟后再试。' };
        }
        const r = typeof deps.triggerScrapeNow === 'function'
          ? await deps.triggerScrapeNow(opUserId, binding.hotelId) : null;
        if (r?.ok) scrapeNowMark(opUserId, nowMs);
        return { kind: 'reply', content: fmtScrapeNowBlock(r, binding.hotelName) };
      }
      case 'hotel_add': {
        // 企微二期 P0-3:添加酒店到触发人账号(与 H5 POST /hotels/monitor 同口径:
        // 限数门/查重/默认竞对圈/首采;daemon 自记 monitor.add 同口径日志)。
        const groupFromUserid = body.from?.userid || '';
        let opUserId = null;
        if (groupFromUserid && typeof deps.findIdentity === 'function') {
          const id = await deps.findIdentity(frameInfo.botId, groupFromUserid);
          if (id?.status === 'active') opUserId = id.userId;
        }
        if (!opUserId) {
          return { kind: 'reply', content: [
            '**ℹ️ 群内添加酒店需先完成配对**',
            '酒店会添加到你自己的账号（计套餐店数上限），因此需要先确认你的身份。',
            '',
            '企微私聊我发送「添加酒店 关键词」可直接操作；',
            '或在单聊完成配对后，群内也能发起。',
            '配对方法：App「我的 → 智能机器人」生成口令 → 企微私聊发给我。',
          ].join('\n') };
        }
        if (typeof deps.searchHotelRows !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const kw = stripIntentKeyword(text, 'hotel_add');
        const r = await deps.searchHotelRows(opUserId, kw);
        if (r?.ok) {
          rememberGroupSession(frameInfo.botId, chatid, { action: 'hotel_add', actionUserId: opUserId, rows: r.rows, pendingAction: null });
        }
        return { kind: 'reply', content: fmtHotelAddSearchList(r, kw) };
      }
      case 'hotel_remove': {
        // 企微二期 P0-3:群内移除对象=当前绑定店,须触发人=绑定 owner(设计文档 §3.4)。
        const groupFromUserid = body.from?.userid || '';
        let opUserId = null;
        if (groupFromUserid && typeof deps.findIdentity === 'function') {
          const id = await deps.findIdentity(frameInfo.botId, groupFromUserid);
          if (id?.status === 'active') opUserId = id.userId;
        }
        if (!opUserId) {
          return { kind: 'reply', content: [
            '**ℹ️ 群内移除酒店需先完成配对**',
            '移除的是本群绑定门店，且仅店主人可操作，需要先确认你的身份。',
            '',
            '企微私聊我发送「移除酒店」可管理自己名下门店；',
            '配对方法：App「我的 → 智能机器人」生成口令 → 企微私聊发给我。',
          ].join('\n') };
        }
        if (String(opUserId) !== String(binding.userId)) {
          return { kind: 'reply', content: '仅店主人可移除本群绑定门店。\n如需移除自己名下其他门店，请企微私聊我发送「移除酒店」。' };
        }
        const rmHotelName = binding.hotelName || binding.hotelId;
        rememberGroupSession(frameInfo.botId, chatid, {
          action: null,
          actionUserId: opUserId,
          rows: [],
          pendingAction: { type: 'hotel_remove', userId: opUserId, hotelId: binding.hotelId, hotelName: rmHotelName },
        });
        return { kind: 'reply', content: fmtHotelRemoveConfirm(rmHotelName) };
      }
      case 'competitor_add': {
        // 企微二期 P0-4:群内加竞对,操作对象=本群绑定店的配置圈,仅店主人可发起(同 hotel_remove 铁律)。
        const groupFromUserid = body.from?.userid || '';
        let opUserId = null;
        if (groupFromUserid && typeof deps.findIdentity === 'function') {
          const id = await deps.findIdentity(frameInfo.botId, groupFromUserid);
          if (id?.status === 'active') opUserId = id.userId;
        }
        if (!opUserId) {
          return { kind: 'reply', content: [
            '**ℹ️ 群内调整竞争圈需先完成配对**',
            '调整的是本群绑定门店的竞争圈，且仅店主人可操作，需要先确认你的身份。',
            '',
            '企微私聊我发送「添加竞对 关键词」可直接操作；',
            '配对方法：App「我的 → 智能机器人」生成口令 → 企微私聊发给我。',
          ].join('\n') };
        }
        if (String(opUserId) !== String(binding.userId)) {
          return { kind: 'reply', content: '仅店主人可调整本群绑定门店的竞争圈。\n如需调整自己名下其他门店，请企微私聊我发送「添加竞对」。' };
        }
        if (typeof deps.getMonitorCompetitors !== 'function' || typeof deps.searchHotelRows !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const targetHotelName = binding.hotelName || binding.hotelId;
        const cur = await deps.getMonitorCompetitors(binding.userId, binding.hotelId);
        const gate = fmtCompetitorGate(cur);
        if (gate) return { kind: 'reply', content: gate };
        if (cur.rows.length >= cur.competitorLimit) {
          return { kind: 'reply', content: `⚠️ 「${targetHotelName}」的竞争圈已满（${cur.competitorLimit} 家）。\n先发「移除竞对」腾出名额，或升级套餐增加名额。` };
        }
        const kw = stripIntentKeyword(text, 'competitor_add');
        // 裸发（无关键词）→ 分集团候选挑选流（2026-10-25 飞书反馈：先列候选再选）
        if (!kw && typeof deps.getCompetitorCandidates === 'function') {
          const candidates = await deps.getCompetitorCandidates(binding.userId, binding.hotelId);
          const listText = fmtCompetitorPickList(candidates, cur, targetHotelName);
          if ((candidates?.rows || []).length) {
            rememberGroupSession(frameInfo.botId, chatid, {
              action: 'competitor_add_pick',
              actionUserId: opUserId,
              rows: candidates.rows,
              pendingAction: null,
              targetHotelId: binding.hotelId,
              targetHotelName,
              competitorRows: cur.rows,
              competitorLimit: cur.competitorLimit,
            });
          }
          return { kind: 'reply', content: listText };
        }
        const providerInfo = parseCompetitorSearchProvider(kw);
        if (providerInfo.providerId && !providerInfo.cleanKw) {
          rememberGroupSession(frameInfo.botId, chatid, {
            action: 'competitor_add_kw',
            actionUserId: opUserId,
            pendingAction: null,
            targetHotelId: binding.hotelId,
            targetHotelName,
            competitorRows: cur.rows,
            competitorLimit: cur.competitorLimit,
            providerId: providerInfo.providerId,
            providerLabel: providerInfo.providerLabel,
          });
          return {
            kind: 'reply',
            content: [
              `📍 已锁定渠道：${providerInfo.providerLabel}（${providerInfo.providerId === 'ctrip' ? '亚朵、如家及单体酒店' : providerInfo.providerId === 'huazhu' ? '全季、汉庭、桔子等' : '维也纳、丽枫、喆啡等'}）`,
              '',
              '**请输入分店名称或地标关键词：**',
              '👉 例如：八大街、高铁站、方特',
            ].join('\n'),
          };
        }
        const searchKw = providerInfo.cleanKw || kw;
        const searchProvider = providerInfo.providerId || undefined;
        const r = await deps.searchHotelRows(opUserId, searchKw, binding.hotelId, searchProvider);
        if (r?.ok) {
          rememberGroupSession(frameInfo.botId, chatid, {
            action: 'competitor_add',
            actionUserId: opUserId,
            rows: r.rows,
            pendingAction: null,
            targetHotelId: binding.hotelId,
            targetHotelName,
            competitorRows: cur.rows,
            providerLabel: providerInfo.providerLabel,
          });
        }
        return { kind: 'reply', content: fmtCompetitorAddSearchList(r, searchKw, cur, targetHotelName, providerInfo.providerLabel) };
      }
      case 'competitor_remove': {
        // 企微二期 P0-4:群内移除竞对,列配置圈→序号→二次确认→写剩余集(仅店主人)。
        const groupFromUserid = body.from?.userid || '';
        let opUserId = null;
        if (groupFromUserid && typeof deps.findIdentity === 'function') {
          const id = await deps.findIdentity(frameInfo.botId, groupFromUserid);
          if (id?.status === 'active') opUserId = id.userId;
        }
        if (!opUserId) {
          return { kind: 'reply', content: [
            '**ℹ️ 群内调整竞争圈需先完成配对**',
            '调整的是本群绑定门店的竞争圈，且仅店主人可操作，需要先确认你的身份。',
            '',
            '企微私聊我发送「移除竞对」可直接操作；',
            '配对方法：App「我的 → 智能机器人」生成口令 → 企微私聊发给我。',
          ].join('\n') };
        }
        if (String(opUserId) !== String(binding.userId)) {
          return { kind: 'reply', content: '仅店主人可调整本群绑定门店的竞争圈。\n如需调整自己名下其他门店，请企微私聊我发送「移除竞对」。' };
        }
        if (typeof deps.getMonitorCompetitors !== 'function') {
          return { kind: 'reply', content: '暂不支持该指令。' };
        }
        const targetHotelName = binding.hotelName || binding.hotelId;
        const cur = await deps.getMonitorCompetitors(binding.userId, binding.hotelId);
        const gate = fmtCompetitorGate(cur);
        if (gate) return { kind: 'reply', content: gate };
        if (!cur.rows.length) {
          return { kind: 'reply', content: `「${targetHotelName}」的竞争圈还没有对手，发送「添加竞对」从周边候选圈选，或「添加竞对 关键词」搜索。\n💡 也可发位置消息或报最近一家华住系酒店名（如「附近 全季××店」）查周边。` };
        }
        if (cur.rows.length === 1) {
          const c = cur.rows[0];
          rememberGroupSession(frameInfo.botId, chatid, {
            action: null,
            actionUserId: opUserId,
            rows: [],
            pendingAction: {
              type: 'competitor_remove',
              userId: binding.userId,
              hotelId: binding.hotelId,
              hotelName: targetHotelName,
              competitorHotelId: c.hotelId,
              competitorName: c.name,
              remainingRows: [],
            },
          });
          return { kind: 'reply', content: fmtCompetitorRemoveConfirm(c.name, targetHotelName) };
        }
        rememberGroupSession(frameInfo.botId, chatid, {
          action: 'competitor_remove',
          actionUserId: opUserId,
          rows: cur.rows,
          pendingAction: null,
          targetHotelId: binding.hotelId,
          targetHotelName,
        });
        return { kind: 'reply', content: fmtCompetitorRemovePickList(cur, targetHotelName) };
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

// 冷启动引导(未配对/进会话主动推送):价值一句话 + 第一步选集团。
// 2026-10-22 改版:不再问「怎么称呼您」——账号由平台身份 ID 静默代建
// (飞书 fs_<openId> / 企微 wx_<userid>,天然唯一),用户名与平台身份强绑定;
// 称呼想改随时「改名 xx」。
// 该文案两处消费:① p2p_chat_create 事件进会话主动推送 ② 未配对首条消息兜底回复。
export const PROVIDER_CHOICE_MENU = [
  '**第 1 步 · 选择您的酒店集团**（直接回复数字）：',
  '1. 华住集团（全季、汉庭、桔子、海友）',
  '2. 锦江集团（维也纳、丽枫、喆啡）',
  '3. 携程（亚朵、如家及其他品牌/单体酒店）',
].join('\n');

export const SINGLE_PAIR_GUIDE = [
  '**👋 欢迎使用 HotelRadar 酒店盯盘助手**',
  '',
  '我是您的 24 小时价格哨兵：自动盯房价、比周边竞对、秒级推送预警，每天为您输出 AI 调价与收益决策。',
  '',
  '添加您的第一家监控酒店只需 3 步，现在开始：',
  '',
  PROVIDER_CHOICE_MENU,
  '',
  '💡 也支持一句话直达，例如「添加酒店 全季 郑州绿博大道店」。',
  '💡 已有 App 账号的老用户，可直接发送 `HR-XXXXXX` 配对口令绑定。',
].join('\n');

// 集团选择宽松识别(onboarding 首步与漏斗第 1 阶段共用):
// 支持数字序号(1/2/3)或品牌名(华住/锦江/携程/单体/其他)。
function parseProviderChoice(input) {
  const text = String(input || '').trim();
  if (/^1|华住/.test(text)) return { providerId: 'huazhu', providerLabel: '华住' };
  if (/^2|锦江/.test(text)) return { providerId: 'jinjiang', providerLabel: '锦江' };
  if (/^3|携程|单体|其他/.test(text)) return { providerId: 'ctrip', providerLabel: '携程' };
  return null;
}

// 竞对搜索渠道识别：
// 1. 显式前缀解析：数字序号或渠道名（如「3 亚朵」「携程 亚朵」「1 汉庭」「华住 汉庭」）
// 2. 纯渠道名/序号输入（无后续关键词，如用户仅输入「携程」「3」「华住」「1」）
// 3. 品牌关键词智能穿透（全季/汉庭/桔子... → huazhu；维也纳/丽枫/喆啡... → jinjiang；亚朵/如家/美居/开元/莫泰/民宿... → ctrip）
function parseCompetitorSearchProvider(rawKw) {
  const text = String(rawKw || '').trim();
  if (!text) return { providerId: '', providerLabel: '', cleanKw: '' };

  // 1. 显式前缀解析：数字序号或渠道名
  const prefixMatch = text.match(/^(1|2|3|华住|锦江|携程)(?!\d)[\s:：]*(.*)$/i);
  if (prefixMatch) {
    const p = parseProviderChoice(prefixMatch[1]);
    if (p) {
      return {
        providerId: p.providerId,
        providerLabel: p.providerLabel,
        cleanKw: (prefixMatch[2] || '').trim(),
      };
    }
  }

  // 2. 品牌关键词智能穿透
  if (/华住|全季|汉庭|桔子|海友|宜必思|漫心|禧玥|花间堂/.test(text)) {
    return { providerId: 'huazhu', providerLabel: '华住', cleanKw: text };
  }
  if (/锦江|维也纳|丽枫|喆啡|希岸|康铂|白玉兰|凯里亚德|锦江之星|锦江都城/.test(text)) {
    return { providerId: 'jinjiang', providerLabel: '锦江', cleanKw: text };
  }
  if (/携程|亚朵|如家|单体|美居|开元|莫泰|格林豪泰|智选假日|希尔顿|万豪|洲际|民宿|客栈/.test(text)) {
    return { providerId: 'ctrip', providerLabel: '携程', cleanKw: text };
  }

  return { providerId: '', providerLabel: '', cleanKw: text };
}

// 单聊屏蔽的群语义指令(单聊无「群」,这些指令在单聊无意义)
// 2026-11-04：switch 移出——单聊多店账号也支持「切换门店」（优化 2，catalog 同步 groupOnly:false）
const GROUP_ONLY_INTENTS = new Set([
  'bind', 'bind_usage', 'unbind', 'chat_hotels',
]);

// 单聊下钻会话:key = `${botId}:${wecomUserid}` → { rows, ts }
// 简版实现:进程内 Map + TTL,重启即失效(可接受,重发「全部门店」即可重建)
const singleSession = new Map();
const SINGLE_SESSION_TTL_MS = 30 * 60 * 1000;
const SINGLE_SESSION_MAX = 1000;

function rememberSingleMenu(botId, wecomUserid, rows, extra = {}) {
  if (singleSession.size >= SINGLE_SESSION_MAX) {
    // 简单淘汰:删除最早插入的一批,防内存无限增长
    const keys = [...singleSession.keys()].slice(0, Math.ceil(SINGLE_SESSION_MAX * 0.1));
    for (const k of keys) singleSession.delete(k);
  }
  singleSession.set(`${botId}:${wecomUserid}`, { rows, ts: Date.now(), current: null, ...extra });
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

// 测试专用:清空单聊会话状态(P0-3 新增 action/pendingAction 会跨用例残留;生产代码不得调用)
export function __resetSingleSessionForTest() {
  singleSession.clear();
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
    case 'price': {
      const p = await deps.getTodayPrice(identity.userId, target.hotelId);
      return fmtPriceBlock(p, target, { minPrice: p?.prevMinPrice });
    }
    case 'stock': {
      // 单聊「库存」应看房态散布,不能与「价格」同文(群聊走 fmtStockBlock)
      const p = await deps.getTodayPrice(identity.userId, target.hotelId);
      return fmtStockBlock(p, target);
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
    case 'advice_review': {
      const sc = typeof deps.getAdviceScorecard === 'function'
        ? await deps.getAdviceScorecard(identity.userId, target.hotelId) : null;
      return fmtScorecardBlock(sc, target);
    }
    case 'alerts': {
      const alerts = await deps.getRecentAlerts(identity.userId, target.hotelId, 5);
      return fmtAlertsBlock(alerts, target);
    }
    case 'scrape_now': {
      // 企微二期 P0:单聊立即采集(会话选中店/第一家),同一套防重与配额口径
      const nowMs = typeof deps.now === 'function' ? deps.now().getTime() : Date.now();
      if (scrapeNowInCooldown(identity.userId, nowMs)) {
        return '⏳ 刚触发过采集，请 1 分钟后再试。';
      }
      const r = typeof deps.triggerScrapeNow === 'function'
        ? await deps.triggerScrapeNow(identity.userId, target.hotelId) : null;
      if (r?.ok) scrapeNowMark(identity.userId, nowMs);
      let ctripHint = '';
      if (r?.ok && (String(target.providerId || '') === 'ctrip' || String(target.hotelId || '').startsWith('ctrip:'))) {
        const cs = typeof deps.getCtripSessionStatus === 'function'
          ? await deps.getCtripSessionStatus(identity.userId).catch(() => null) : null;
        if (!cs || cs.status !== 'active') {
          ctripHint = '\n\n🔑 携程渠道需扫码登录后才能采集；若未收到绑定二维码，请回复「采集」重试或联系管理员。';
        }
      }
      return fmtScrapeNowBlock(r, target.hotelName) + ctripHint;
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

// 单聊进会话欢迎语(enter_chat 分流用):简短引导,详情交给「帮助」。
// 群聊欢迎语用 helpText()(群版指令表);单聊用户首次进会话不应收到群指令(绑定口令等)。
export function singleChatWelcome() {
  return [
    '👋 我是 HotelRadar 酒店助手（个人版）',
    '· 发送「帮助」查看全部指令',
    '· 发送「全部门店」一屏看所有门店',
    '· 发送「概览」「价格」查当前门店明细',
  ].join('\n');
}

// 单聊命令派生帮助文案(人视角)——2026-10-28 起委托 catalog 单一事实源渲染，
// 防与群菜单双源漂移；🔗/群指令过滤/网页版区详见 catalog.renderSingleHelpText。
function singleHelpText() {
  return renderSingleHelpText();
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
  const raw = frameInfo?.frame?.body?.text?.content || '';
  const text = String(raw || '').trim();

  // 未配对:先尝试口令配对,再看是否处于多轮注册会话中,最后进入冷启动
  if (!identity) {
    const userid = frameInfo?.frame?.body?.from?.userid;

    // 1. 全局「取消」
    if (/^(取消|算了|退出)$/.test(text.replace(/\s+/g, ''))) {
      rememberSingleMenu(frameInfo?.botId, wecomUserid, [], { onboarding_step: null });
      return { kind: 'reply', content: '已取消操作。如需重新开始，请随时给我发任意消息。' };
    }

    // 2. 老用户口令配对优先级最高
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
            '- 「复盘」—— 看过去 30 天建议的方向命中率',
            '',
            '💡 门店群里的「绑定 / 切换」指令在群里用，这里负责随时查数据',
          ].join('\n'),
        };
      }
      return { kind: 'reply', content: '口令无效或已过期，请在 App 重新生成后再发给我。' };
    }

    // 3. 零门槛静默建号：用户名从平台身份 ID 自动派生(fs_<openId>/wx_<userid>)，不再问称呼。
    //    建号后首条消息智能分流：① 集团选择 → 直接进漏斗第 2 阶；② 「添加酒店…」→ 顺流落入智能穿透；
    //    ③ 其余(你好/在吗等) → 确认建号 + 第一步选集团引导。
    if (typeof deps.registerUserByBot === 'function' && userid) {
      // 飞书身份档案（2026-10-26）：openId+chatId → name/mobile。
      // ① 手机号匹配：mobile 命中已有 App 账号（User.phone）免口令直接关联；
      // ② 用户名同步：飞书名（内部 contact API / 外部 p2p 会话名）作 displayName，
      //    建号不再用不可读的 fs_<openId>（用户拍板「系统用户名跟飞书身份字段同步」）。
      // 口令消息已在上方优先处理，不会走到这里（口令优先级高于手机号/名字查询）。
      let phoneHint = '';
      let nameHint = '';
      if ((frameInfo.platform || 'wecom') === 'feishu' && typeof deps.getFeishuUserProfile === 'function') {
        try {
          const p = await deps.getFeishuUserProfile(frameInfo.botId, userid, frameInfo.feishuChatId);
          if (p?.ok) {
            if (p.mobile) phoneHint = normalizePhone(p.mobile);
            if (p.name) nameHint = String(p.name).trim().slice(0, 40); // daemon 侧再清洗限长
          }
        } catch (err) {
          console.error('[aibot] 飞书身份查询失败:', err?.message || err);
        }
      }
      const regRes = await deps.registerUserByBot({
        username: '', // 留空 = 自动模式：从平台身份派生，与身份强绑定
        platform: frameInfo.platform || 'wecom',
        openId: userid,
        unionId: frameInfo.feishuUnionId || '',
        botId: frameInfo.botId,
        phone: phoneHint || undefined,
        displayName: nameHint || undefined,
      });
      if (!regRes?.ok || !regRes?.identity) {
        return { kind: 'reply', content: '账号创建遇到一点小问题，请稍后再试或回复「取消」。' };
      }
      identity = regRes.identity; // 立即提升为已激活身份
      // 手机号命中已有账号：直接确认关联，不进建号漏斗（老用户即刻可用）
      if (regRes.matchedByPhone) {
        return { kind: 'reply', content: [
          `✅ 已自动关联您的 App 账号「${regRes.user?.username || ''}」，门店数据已就绪。`,
          '- 「全部门店」—— 看所有门店今日情况',
          '- 「价格」「竞对」—— 单店查询与比价',
          '',
          '💡 如这不是您的账号，请到 App「我的 → 智能机器人」生成配对口令发给我重新绑定。',
        ].join('\n') };
      }
      const createdLine = '✅ 专属账号已创建，已自动绑定您的平台身份（称呼随时可发「改名 xx」修改）。';
      // 需求 1（2026-10-25）：已有 App 账号的老用户私聊会静默建空号，若不提示
      // 口令绑定路径，他会以为 H5 里的门店数据丢了。此行让两种用户都不迷路：
      // 新用户忽略即可，老用户照指引发口令即可关联现有账号。
      const legacyBindLine = '如果您已有 App 账号：到 App「我的 → 智能机器人」生成配对口令，直接发给我即可绑定现有账号与门店数据。';;
      // 分流顺序：hotel_add 智能穿透 > 集团选择 > 寒暄引导。
      // （品牌词如「全季」会同时命中集团选择，必须让「添加酒店 全季 郑州…」优先走一句话直达）
      if (parseIntent(text).intent === 'hotel_add') {
        // ② hotel_add：不设漏斗状态，顺流落入下方智能穿透分支处理本条消息
      } else {
        const providerChoice = parseProviderChoice(text);
        if (providerChoice) {
          // ① 首条消息就是集团选择：建号 + 选平台一步完成，直接问城市
          rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
            onboarding_step: 'ask_city',
            providerId: providerChoice.providerId,
            providerLabel: providerChoice.providerLabel,
            userId: identity.userId,
          });
          return {
            kind: 'reply',
            content: [
              createdLine,
              `✅ 已选平台：${providerChoice.providerLabel}`,
              '',
              '**请问分店位于哪个城市？**',
              '👉 请直接回复城市名称（例如：郑州、杭州、上海）：',
              '',
              legacyBindLine,
            ].join('\n'),
          };
        }
        // ③ 寒暄/其他：确认建号 + 第一步引导，后续消息交给漏斗状态机
        rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
          onboarding_step: 'ask_provider',
          userId: identity.userId,
        });
        return { kind: 'reply', content: [createdLine, '', PROVIDER_CHOICE_MENU, '', legacyBindLine].join('\n') };
      }
    } else {
      // 兑底：注册依赖缺失时至少给出价值引导
      return { kind: 'reply', content: SINGLE_PAIR_GUIDE };
    }
  }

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
      // 长店名截断:一家店 22 字就能把整行推到 88 显示宽(手机一屏 ~44),导致折行难读
      const name = clipText(r.hotelName || r.hotelId, 22);
      lines.push(`${i + 1}. ${name}：最低 ${price}${sold}${alert}`);
    }
    lines.push('', '💡 回复序号可查单店详情，也可「序号+功能」直查（如「2」「2 价格」「2告警」）');
    rememberSingleMenu(frameInfo?.botId, wecomUserid,
      rows.map((r) => ({ hotelId: r.hotelId, hotelName: r.hotelName || r.hotelId })));
    return { kind: 'reply', content: lines.join('\n') };
  }

  // 企微二期 P0-3:多轮状态消费(确认/取消/action 序号)优先于普通下钻。
  // 单聊会话只有本人,无发起人校验问题;其余消息静默覆盖悬挂状态(§5.1)。
  const sess = takeSingleMenu(frameInfo?.botId, wecomUserid);

  // ============ Onboarding 三阶搜店添加状态机 (已建号活跃用户) ============
  if (sess?.onboarding_step) {
    if (/^(取消|算了|退出)$/.test(text.replace(/\s+/g, ''))) {
      rememberSingleMenu(frameInfo?.botId, wecomUserid, [], { onboarding_step: null });
      return { kind: 'reply', content: '已取消操作。如需添加酒店，请随时回复「添加酒店」。' };
    }

    // 阶段 1: 选集团 (ask_provider)
    if (sess.onboarding_step === 'ask_provider') {
      const providerChoice = parseProviderChoice(text);
      if (providerChoice) {
        rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
          ...sess,
          onboarding_step: 'ask_city',
          providerId: providerChoice.providerId,
          providerLabel: providerChoice.providerLabel,
        });
        return {
          kind: 'reply',
          content: [
            `✅ 已选平台：${providerChoice.providerLabel}`,
            '',
            '**请问分店位于哪个城市？**',
            '👉 请直接回复城市名称（例如：郑州、杭州、上海）：',
          ].join('\n'),
        };
      }
      return {
        kind: 'reply',
        content: [
          '⚠️ 请回复对应的数字序号选择平台或集团：',
          '1. 华住集团（全季、汉庭、桔子等）',
          '2. 锦江集团（维也纳、丽枫、喆啡等）',
          '3. 携程（单体酒店、亚朵、如家等）',
          '',
          '回复「取消」可退出。',
        ].join('\n'),
      };
    }

    // 阶段 2: 选城市 (ask_city)
    if (sess.onboarding_step === 'ask_city') {
      const city = text.replace(/(市|省)$/, '').trim();
      if (!city || city.length < 2 || city.length > 10) {
        return { kind: 'reply', content: '请输入正确的城市名（例如：郑州、杭州）：' };
      }
      rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
        ...sess,
        onboarding_step: 'ask_hotel_kw',
        city,
      });
      return {
        kind: 'reply',
        content: [
          `📍 已选城市：${city}`,
          '',
          '**请输入分店名称或地标关键词：**',
          '👉 例如：绿博大道、东站、二七广场',
        ].join('\n'),
      };
    }

    // 阶段 3: 输店名并搜索 (ask_hotel_kw)
    if (sess.onboarding_step === 'ask_hotel_kw') {
      const kw = text.trim();
      if (!kw) return { kind: 'reply', content: '请输入分店名称或关键词进行搜索：' };
      if (typeof deps.searchHotelRows !== 'function') {
        return { kind: 'reply', content: '搜索服务暂不可用，请稍后再试。' };
      }
      const r = await deps.searchHotelRows(identity.userId, kw, sess.city, sess.providerId);
      if (!r?.ok || !r.rows?.length) {
        return {
          kind: 'reply',
          content: `🔍 在 ${sess.city} 未找到与“${kw}”相关的 ${sess.providerLabel} 酒店。\n请检查是否有错别字，直接重新输入关键词搜索，或回复「取消」退出。`,
        };
      }
      rememberSingleMenu(frameInfo?.botId, wecomUserid, r.rows, {
        ...sess,
        onboarding_step: 'select_hotel_idx',
        rows: r.rows,
      });
      const lines = [
        `🔍 为您在 **${sess.city}** 找到以下 **${sess.providerLabel}** 旗下酒店：`,
        '',
      ];
      for (let i = 0; i < r.rows.length; i++) {
        lines.push(`${i + 1}. ${r.rows[i].name}`);
      }
      lines.push('', '👉 请回复数字序号（如 1）确认添加该酒店；回复「取消」放弃。');
      return { kind: 'reply', content: lines.join('\n') };
    }

    // 阶段 4: 选择序号添加酒店 (select_hotel_idx)
    if (sess.onboarding_step === 'select_hotel_idx') {
      const aDrill = splitDrillNumber(text);
      if (aDrill && sess.rows?.length) {
        const idx = aDrill.n - 1;
        if (idx < 0 || idx >= sess.rows.length) {
          return { kind: 'reply', content: `序号超出范围（共 ${sess.rows.length} 项），请回复数字序号或回复「取消」。` };
        }
        const picked = sess.rows[idx];
        rememberSingleMenu(frameInfo?.botId, wecomUserid, [], { onboarding_step: null });
        if (typeof deps.addMonitorHotel === 'function') {
          const addRes = await deps.addMonitorHotel(identity.userId, picked);
          if (addRes?.ok) {
            // 顺便尝试查一次今日价格作为见面礼
            let priceSnippet = '';
            if (typeof deps.getTodayPrice === 'function') {
              try {
                const tp = await deps.getTodayPrice(identity.userId, picked.hotelId);
                if (tp?.minPrice) {
                  priceSnippet = `\n· **今日最低挂牌**：¥${Math.round(tp.minPrice)}`;
                }
              } catch {
                // 忽略首采即时读取异常，不阻塞添加成功的主流程
              }
            }
            // 携程渠道感知：登录态不可用时在添加成功的当下就告知用户（修复「搜索不需要登录态、
            // 采集需要，但用户毫不知情直到数据缺失」的断层；二维码由 daemon 添加时主动推送）
            let ctripHint = '';
            if (String(picked.providerId || '') === 'ctrip' || String(picked.hotelId || '').startsWith('ctrip:')) {
              let cs = null;
              if (typeof deps.getCtripSessionStatus === 'function') {
                cs = await deps.getCtripSessionStatus(identity.userId).catch(() => null);
              }
              if (!cs || cs.status !== 'active') {
                ctripHint = cs?.status === 'rebinding'
                  ? '\n🔑 携程渠道需扫码登录后才能采集，**绑定二维码已推送到本会话**，请在 7 分钟内扫码完成。'
                  : '\n🔑 携程渠道需扫码登录后才能采集，**绑定二维码稍后会推送到本会话**，请留意并在 7 分钟内扫码完成；期间华住/锦江等直连渠道不受影响。';
              }
            }
            return {
              kind: 'reply',
              content: [
                `🎉 **成功添加监控酒店：${picked.name}！**`,
                '已为您自动完成基线建档与首期数据抓取。',
                priceSnippet ? `\n📊 【今日盘口速报】${priceSnippet}` : '',
                ctripHint,
                '',
                '💡 **现在您可以在这里直接发指令查数据：**',
                '- 「价格」/「库存」—— 查看本店各房型今日售价与房态',
                '- 「未来」—— 查看未来 7 天走势与周末溢价',
                '- 「竞对」—— 查看周边对手价格与竞争圈差价',
                '- 「建议」—— 查看 AI 调价决策与时机触发器',
                '- 「改名 xx」—— 修改机器人对您的称呼',
              ].filter(Boolean).join('\n'),
            };
          }
          return { kind: 'reply', content: fmtHotelAddResult(addRes) };
        }
      }
      return { kind: 'reply', content: '请回复数字序号确认添加，或回复「取消」。' };
    }
  }

  if (sess?.pendingAction && /^(确认|确定|取消|算了)$/.test(text.replace(/\s+/g, ''))) {
    if (/^(取消|算了)$/.test(text.replace(/\s+/g, ''))) {
      sess.pendingAction = null;
      return { kind: 'reply', content: '已取消，未做任何改动。' };
    }
    const pa = sess.pendingAction;
    sess.pendingAction = null;
    if (pa.type === 'competitor_remove') {
      const r = typeof deps.updateCompetitors === 'function'
        ? await deps.updateCompetitors(pa.userId, pa.hotelId, pa.remainingRows || []) : null;
      return { kind: 'reply', content: fmtCompetitorRemoveResult(r, pa.competitorName, pa.hotelName) };
    }
    const r = typeof deps.removeMonitorHotel === 'function'
      ? await deps.removeMonitorHotel(pa.userId, pa.hotelId) : null;
    return { kind: 'reply', content: fmtHotelRemoveResult(r, pa.hotelName, false) };
  }
  {
    const aDrill = splitDrillNumber(text);
    if (sess?.action === 'competitor_add_pick') {
      // 候选挑选多选消费：必须在 splitDrillNumber 之前拦截（「1 3」会被误拆成单序号+功能词）
      const canceled = /^(取消|算了)$/.test((text || '').replace(/\s+/g, ''));
      if (canceled) {
        sess.action = null;
        return { kind: 'reply', content: '已取消，未做任何改动。' };
      }
      const nums = splitPickNumbers(text);
      if (!nums) {
        return { kind: 'reply', content: '请回复序号选择候选（可多选，如「1 3」），或回复「取消」放弃。' };
      }
      const outOfRange = nums.filter((n) => n > sess.rows.length);
      if (outOfRange.length) {
        return { kind: 'reply', content: `序号超出范围（共 ${sess.rows.length} 项），回复「取消」放弃。` };
      }
      const existingRows = sess.competitorRows || [];
      const existingIds = new Set(existingRows.map((c) => String(c.hotelId)));
      const limit = Number(sess.competitorLimit) || existingRows.length + nums.length;
      const inCircleNames = [];
      const pickedRows = [];
      for (const n of nums) {
        const row = sess.rows[n - 1];
        if (existingIds.has(String(row.hotelId))) {
          inCircleNames.push(row.name);
          continue;
        }
        if (pickedRows.length + existingRows.length >= limit) continue;
        pickedRows.push(row);
      }
      if (!pickedRows.length) {
        const reason = inCircleNames.length
          ? `所选酒店已在竞争圈中，无需重复添加（${inCircleNames.join('、')}）。`
          : '所选序号无可新增的候选（可能已超出名额）。';
        return { kind: 'reply', content: reason };
      }
      sess.action = null;
      const truncatedCount = nums.length - pickedRows.length - inCircleNames.length;
      const r = typeof deps.updateCompetitors === 'function'
        ? await deps.updateCompetitors(identity.userId, sess.targetHotelId, [...existingRows, ...pickedRows]) : null;
      return { kind: 'reply', content: fmtCompetitorPickResult(r, pickedRows.map((x) => x.name), sess.targetHotelName, inCircleNames.length, truncatedCount > 0 ? truncatedCount : 0) };
    }
    if (sess?.action === 'competitor_add_kw') {
      const canceled = /^(取消|算了)$/.test((text || '').replace(/\s+/g, ''));
      if (canceled) {
        sess.action = null;
        return { kind: 'reply', content: '已取消，未做任何改动。' };
      }
      const kw = text.trim();
      if (!kw) return { kind: 'reply', content: '请输入分店名称或关键词进行搜索：' };
      if (typeof deps.searchHotelRows !== 'function') {
        return { kind: 'reply', content: '搜索服务暂不可用，请稍后再试。' };
      }
      const r = await deps.searchHotelRows(identity.userId, kw, sess.targetHotelId, sess.providerId);
      if (r?.ok) {
        rememberSingleMenu(frameInfo?.botId, wecomUserid, r.rows, {
          action: 'competitor_add',
          pendingAction: null,
          targetHotelId: sess.targetHotelId,
          targetHotelName: sess.targetHotelName,
          competitorRows: sess.competitorRows,
          providerLabel: sess.providerLabel,
        });
      }
      return {
        kind: 'reply',
        content: fmtCompetitorAddSearchList(r, kw, { rows: sess.competitorRows || [], competitorLimit: sess.competitorLimit || 3 }, sess.targetHotelName, sess.providerLabel),
      };
    }
    if (aDrill && sess?.action) {
      const idx = aDrill.n - 1;
      if (idx >= sess.rows.length) {
        return { kind: 'reply', content: `序号超出范围（共 ${sess.rows.length} 项），回复「取消」放弃。` };
      }
      if (sess.action === 'hotel_add') {
        const row = sess.rows[idx];
        sess.action = null;
        const r = typeof deps.addMonitorHotel === 'function'
          ? await deps.addMonitorHotel(identity.userId, row) : null;
        return { kind: 'reply', content: fmtHotelAddResult(r) };
      }
      if (sess.action === 'hotel_remove') {
        const h = sess.rows[idx];
        sess.action = null;
        sess.pendingAction = { type: 'hotel_remove', userId: identity.userId, hotelId: h.hotelId, hotelName: h.hotelName || h.hotelId };
        return { kind: 'reply', content: fmtHotelRemoveConfirm(h.hotelName || h.hotelId) };
      }
      if (sess.action === 'competitor_add') {
        const row = sess.rows[idx];
        const existingRows = sess.competitorRows || [];
        sess.action = null;
        if (existingRows.some((c) => String(c.hotelId) === String(row.hotelId))) {
          return { kind: 'reply', content: `「${row.name}」已在「${sess.targetHotelName}」的竞争圈中，无需重复添加。` };
        }
        const r = typeof deps.updateCompetitors === 'function'
          ? await deps.updateCompetitors(identity.userId, sess.targetHotelId, [...existingRows, row]) : null;
        return { kind: 'reply', content: fmtCompetitorAddResult(r, row.name, sess.targetHotelName) };
      }
      if (sess.action === 'competitor_remove') {
        const c = sess.rows[idx];
        sess.action = null;
        const remainingRows = sess.rows.filter((x) => String(x.hotelId) !== String(c.hotelId));
        sess.pendingAction = {
          type: 'competitor_remove',
          userId: identity.userId,
          hotelId: sess.targetHotelId,
          hotelName: sess.targetHotelName,
          competitorHotelId: c.hotelId,
          competitorName: c.name,
          remainingRows,
        };
        return { kind: 'reply', content: fmtCompetitorRemoveConfirm(c.name, sess.targetHotelName) };
      }
    }
    if (sess) {
      // 其余消息:静默覆盖悬挂状态
      sess.action = null;
      sess.pendingAction = null;
    }
  }

  // 简版下钻:「3」「3 价格」「价格3」命中上一次「全部门店」列表;
  // 会话记住「当前选中门店」,后续裸功能词(如「价格」)也查这家
  const drill = splitDrillNumber(text);
  if (drill && sess && sess.rows?.length > 0) {
    const restIntent = drill.rest ? parseIntent(drill.rest).intent : 'overview';
    // 若整句命中群语义指令（如「绑定 HR-xxx」），优先受群语义拦截，不能当作序号下钻
    if (!GROUP_ONLY_INTENTS.has(parseIntent(text).intent)) {
      const idx = drill.n - 1;
      if (idx >= sess.rows.length) {
        return { kind: 'reply', content: `序号超出范围（共 ${sess.rows.length} 家），回复「全部门店」可重新查看。` };
      }
      const picked = sess.rows[idx];
      const targetCtx = { hotelName: picked.hotelName || picked.hotelId, hotelId: picked.hotelId };
      const block = await runSingleHotelIntent(restIntent, identity, deps, targetCtx);
      if (block != null) {
        sess.current = idx;
        sess.ts = Date.now(); // 命中续期:会话内继续聊不中断
        return { kind: 'reply', content: block };
      }
      // 功能词不可识别:落回正常解析,且不设置当前门店
    }
  }

  const { intent, slots } = parseIntent(text);

  // 单聊「切换门店」（2026-11-04 优化 2）：多店账号把当前工作门店持久到会话。
  // 与群聊 switch case 语义对齐，但数据源是 listUserHotels 而非群绑定列表。
  if (intent === 'switch' && typeof deps.listUserHotels === 'function') {
    const hotels = await deps.listUserHotels(identity.userId);
    if (!hotels || !hotels.length) {
      return { kind: 'reply', content: '你还没有监控中的门店，请先发「添加酒店」或到 App 添加。' };
    }
    if (hotels.length <= 1) {
      return { kind: 'reply', content: '你只监控了 1 家门店，无需切换。' };
    }
    const prevSess = takeSingleMenu(frameInfo?.botId, wecomUserid);
    const prevPicked = prevSess?.current != null ? prevSess.rows?.[prevSess.current] : null;
    const currentHotelId = prevPicked?.hotelId || hotels[0]?.hotelId;
    if (slots.index == null) {
      // 裸发：列候选并标注当前店
      const lines = ['**🏬 切换门店**（回复序号切换）', ''];
      hotels.forEach((h, i) => {
        const mark = String(h.hotelId) === String(currentHotelId) ? ' ✅ 当前' : '';
        lines.push(`${i + 1}. ${h.hotelName || h.hotelId}${mark}`);
      });
      rememberSingleMenu(frameInfo?.botId, wecomUserid,
        hotels.map((h) => ({ hotelId: h.hotelId, hotelName: h.hotelName || h.hotelId })));
      return { kind: 'reply', content: lines.join('\n') };
    }
    const idx = slots.index - 1;
    if (idx < 0 || idx >= hotels.length) {
      return { kind: 'reply', content: `序号超出范围（共 ${hotels.length} 家），回复「切换门店」查看列表。` };
    }
    const target = hotels[idx];
    // 持久会话：后续不带序号的查询都指向这家（takeSingleMenu 消费后重建）
    rememberSingleMenu(frameInfo?.botId, wecomUserid,
      hotels.map((h) => ({ hotelId: h.hotelId, hotelName: h.hotelName || h.hotelId })),
      { current: idx });
    const wasCurrent = String(target.hotelId) === String(currentHotelId);
    return { kind: 'reply', content: [
      wasCurrent
        ? `ℹ️ 「${target.hotelName || target.hotelId}」已是当前门店，无需切换。`
        : `✅ 已切换到「${target.hotelName || target.hotelId}」`,
      '',
      '后续不带序号的查询都会针对这家门店。',
    ].join('\n') };
  }

  if (intent === 'nearby') {
    // 附近门店:来源=飞书位置消息(转成「附近 lat,lng 名称」)、用户手输坐标、或店名锚点
    //（「附近 汉庭万科广场」→ 官方坐标做原点，2026-11-04 拍板）。
    const coords = parseNearbyCoords(text);
    if (!coords) {
      // 坐标路未命中 → 试店名锚点路（仅当 deps 注入了解析器，未注入时保持旧引导）
      const anchorParsed = typeof deps.resolveNearbyAnchor === 'function'
        ? parseNearbyAnchor(text)
        : null;
      if (anchorParsed?.anchor) {
        let anchorPoint = null;
        try {
          anchorPoint = await deps.resolveNearbyAnchor(anchorParsed.anchor);
        } catch (err) {
          console.error('[aibot] 附近锚点解析失败:', err?.message || err);
        }
        if (anchorPoint?.lat != null && anchorPoint?.lng != null) {
          if (typeof deps.searchNearbyHotels !== 'function') {
            return { kind: 'reply', content: '附近门店查询暂不可用，请稍后再试。' };
          }
          let anchorResult = null;
          try {
            anchorResult = await deps.searchNearbyHotels(anchorPoint.lat, anchorPoint.lng, {
              hint: anchorPoint.name || anchorParsed.anchor,
              radiusKm: 10,
            });
          } catch (err) {
            console.error('[aibot] 附近门店查询失败(锚点):', err?.message || err);
          }
          const originLabel = anchorPoint.name || anchorParsed.anchor;
          if (!anchorResult || anchorResult.ok === false) {
            return { kind: 'reply', content: buildNearbyHotelsReply({ ok: false, origin: { lat: anchorPoint.lat, lng: anchorPoint.lng } }) };
          }
          return { kind: 'reply', content: buildNearbyHotelsReply({ ...anchorResult, origin: { lat: anchorPoint.lat, lng: anchorPoint.lng }, originName: originLabel }) };
        }
        // 锚点没搜到店 → 引导发位置（不报错，给台阶）
        return { kind: 'reply', content: [
          `没有找到「${anchorParsed.anchor}」这家店。`,
          '',
          '📍 可以直接发送一个「位置」查附近门店（点聊天框「+」→ 位置 → 选点发送），',
          '或报一家华住系酒店名当原点，如「附近 全季郑州绿博大道」。',
          '',
          '💡 店名建议包含品牌与地区，更易命中。',
        ].join('\n') };
      }
      return { kind: 'reply', content: [
        '📍 **附近门店**（华住 / 锦江各最多 10 家，按距离由近及远）',
        '',
        '两种方式任选：',
        '① 发送一个「位置」——点聊天框「+」→ 位置 → 选点发送；',
        '② 报一家华住系酒店名当原点——如「附近 汉庭万科广场」。',
        '',
        '💡 想按名字找店？发「添加酒店 品牌 关键词」。',
      ].join('\n') };
    }
    if (typeof deps.searchNearbyHotels !== 'function') {
      return { kind: 'reply', content: '附近门店查询暂不可用，请稍后再试。' };
    }
    let r = null;
    try {
      r = await deps.searchNearbyHotels(coords.lat, coords.lng, { hint: coords.hint, radiusKm: 10 });
    } catch (err) {
      console.error('[aibot] 附近门店查询失败:', err?.message || err);
    }
    if (!r || r.ok === false) {
      return { kind: 'reply', content: buildNearbyHotelsReply({ ok: false, origin: { lat: coords.lat, lng: coords.lng } }) };
    }
    return { kind: 'reply', content: buildNearbyHotelsReply({ ...r, origin: { lat: coords.lat, lng: coords.lng } }) };
  }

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

  if (intent === 'my_plan') {
    // 企微二期 P0:单聊查套餐(纯读,需已配对——走到这里 identity 已必存在)
    if (typeof deps.getMyPlan !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const plan = await deps.getMyPlan(identity.userId);
    return { kind: 'reply', content: fmtMyPlanBlock(plan) };
  }

  if (intent === 'profile_rename') {
    // 「改名 xx」：更新展示称呼。登录名(username)不动，与平台身份的绑定不受影响。
    const newName = text
      .replace(/^(?:改名|改称呼|修改称呼|叫我)[\s:：，,]*/, '')
      .replace(/[\s\r\n]+/g, '')
      .trim();
    if (!newName || newName.length < 2 || newName.length > 20) {
      return {
        kind: 'reply',
        content: [
          '请告诉我您想使用的称呼，格式：**改名 xx**（例如：`改名 张店长`）',
          '称呼仅用于展示问候，不影响账号与数据。',
        ].join('\n'),
      };
    }
    if (typeof deps.updateUserNickname !== 'function') {
      return { kind: 'reply', content: '改名服务暂不可用，请稍后再试。' };
    }
    const r = await deps.updateUserNickname(identity.userId, newName);
    if (r?.ok) {
      return { kind: 'reply', content: `✅ 好的，以后就叫您「${r.nickname}」了！` };
    }
    return { kind: 'reply', content: r?.error === 'invalid_nickname' ? '称呼长度需在 2 到 20 个字之间，请重新回复：**改名 xx**' : '改名遇到一点小问题，请稍后再试。' };
  }

  if (intent === 'hotel_add') {
    // 无论是单发「添加酒店」还是带词「添加亚朵酒店郑州八大街店」，均进入三阶漏斗
    const rawKw = stripIntentKeyword(text, 'hotel_add').trim();
    // 智能提取：若用户直接说了集团（华住/锦江/携程/亚朵等），智能初筛
    let detectedProvider = '';
    let detectedLabel = '';
    let cleanKw = rawKw;
    if (/华住|全季|汉庭|桔子|海友/.test(cleanKw)) {
      detectedProvider = 'huazhu';
      detectedLabel = '华住';
    } else if (/锦江|维也纳|丽枫|喆啡/.test(cleanKw)) {
      detectedProvider = 'jinjiang';
      detectedLabel = '锦江';
    } else if (/携程|亚朵|如家|单体|美居/.test(cleanKw)) {
      detectedProvider = 'ctrip';
      detectedLabel = '携程';
    }

    if (detectedProvider) {
      // 提取城市与分店
      let detectedCity = '';
      const cityMatch = cleanKw.match(/(郑州|杭州|上海|北京|广州|深圳|洛阳|开封|西安|成都|武汉|南京|苏州|长沙|青岛|天津|重庆)/);
      if (cityMatch) {
        detectedCity = cityMatch[1];
        cleanKw = cleanKw.replace(detectedCity, '').trim();
      }
      cleanKw = cleanKw.replace(/^(华住|锦江|携程|全季|汉庭|亚朵|维也纳|酒店)[\s:：]?/g, '').trim() || rawKw;

      if (!detectedCity) {
        // 如果用户名下已有店，或者默认带词老逻辑：尝试直搜一次
        const rDirect = await deps.searchHotelRows(identity.userId, cleanKw || rawKw);
        if (rDirect?.ok && rDirect.rows?.length) {
          rememberSingleMenu(frameInfo?.botId, wecomUserid, rDirect.rows, { action: 'hotel_add', pendingAction: null });
          return { kind: 'reply', content: fmtHotelAddSearchList(rDirect, cleanKw || rawKw) };
        }
      }

      if (detectedCity && cleanKw) {
        // 三要素齐全（集团、城市、店名关键词），直接发起检索！
        const r = await deps.searchHotelRows(identity.userId, cleanKw, detectedCity, detectedProvider);
        if (r?.ok && r.rows?.length) {
          rememberSingleMenu(frameInfo?.botId, wecomUserid, r.rows, {
            onboarding_step: 'select_hotel_idx',
            rows: r.rows,
            city: detectedCity,
            providerId: detectedProvider,
            providerLabel: detectedLabel,
          });
          const lines = [
            `🔍 为您在 **${detectedCity}** 找到以下 **${detectedLabel}** 旗下酒店：`,
            '',
          ];
          for (let i = 0; i < r.rows.length; i++) {
            lines.push(`${i + 1}. ${r.rows[i].name}`);
          }
          lines.push('', '👉 请回复数字序号（如 1）确认添加该酒店；回复「取消」放弃。');
          return { kind: 'reply', content: lines.join('\n') };
        }
      }

      if (detectedCity) {
        rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
          onboarding_step: 'ask_hotel_kw',
          providerId: detectedProvider,
          providerLabel: detectedLabel,
          city: detectedCity,
        });
        return {
          kind: 'reply',
          content: [
            `📍 已锁定：${detectedLabel} · ${detectedCity}`,
            '',
            '**请输入分店名称或地标关键词：**',
            '👉 例如：八大街、高铁站、方特',
          ].join('\n'),
        };
      }

      rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
        onboarding_step: 'ask_city',
        providerId: detectedProvider,
        providerLabel: detectedLabel,
      });
      return {
        kind: 'reply',
        content: [
          `✅ 已选平台：${detectedLabel}`,
          '',
          '**请问分店位于哪个城市？**',
          '👉 请直接回复城市名称（例如：郑州、杭州、上海）：',
        ].join('\n'),
      };
    }

    // 未识别出集团，进入标准的选集团第一步
    rememberSingleMenu(frameInfo?.botId, wecomUserid, [], { onboarding_step: 'ask_provider' });
    return {
      kind: 'reply',
      content: [
        '现在为您添加监控酒店。',
        '**请选择您的酒店所属平台或集团：**',
        '1. 华住集团（全季、汉庭、桔子、海友等）',
        '2. 锦江集团（维也纳、丽枫、喆啡等）',
        '3. 携程（单体酒店、亚朵、如家等其他品牌）',
        '',
        '👉 请直接回复数字序号（如 1 或 3，回复「取消」退出）：',
      ].join('\n'),
    };
  }

  if (intent === 'hotel_remove') {
    // 企微二期 P0-3:列名下店→序号→二次确认→移除(本人名下)
    if (typeof deps.listUserHotels !== 'function' || typeof deps.removeMonitorHotel !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const hotels = await deps.listUserHotels(identity.userId);
    if (!hotels || !hotels.length) {
      return { kind: 'reply', content: '你还没有监控中的门店。' };
    }
    if (hotels.length === 1) {
      const h = hotels[0];
      rememberSingleMenu(frameInfo?.botId, wecomUserid, hotels, {
        action: null,
        pendingAction: { type: 'hotel_remove', userId: identity.userId, hotelId: h.hotelId, hotelName: h.hotelName || h.hotelId },
      });
      return { kind: 'reply', content: fmtHotelRemoveConfirm(h.hotelName || h.hotelId) };
    }
    rememberSingleMenu(frameInfo?.botId, wecomUserid, hotels, { action: 'hotel_remove', pendingAction: null });
    return { kind: 'reply', content: fmtHotelRemovePickList(hotels) };
  }

  if (intent === 'competitor_add') {
    // 企微二期 P0-4:搜索→序号→加入会话选中店(或名下第一家)的竞争圈(同 H5 PUT 口径)
    if (typeof deps.getMonitorCompetitors !== 'function'
      || typeof deps.searchHotelRows !== 'function' || typeof deps.listUserHotels !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const hotels = await deps.listUserHotels(identity.userId);
    if (!hotels || !hotels.length) {
      return { kind: 'reply', content: '你还没有监控中的门店，请先发「添加酒店」或到 App 添加。' };
    }
    const picked = sess?.current != null ? sess.rows[sess.current] : null;
    const target = picked || hotels[0];
    const targetCtx = { hotelId: target.hotelId, hotelName: target.hotelName || target.hotelId };
    const cur = await deps.getMonitorCompetitors(identity.userId, targetCtx.hotelId);
    const gate = fmtCompetitorGate(cur);
    if (gate) return { kind: 'reply', content: gate };
    if (cur.rows.length >= cur.competitorLimit) {
      return { kind: 'reply', content: `⚠️ 「${targetCtx.hotelName}」的竞争圈已满（${cur.competitorLimit} 家）。\n先发「移除竞对」腾出名额，或升级套餐增加名额。` };
    }
    const kw = stripIntentKeyword(text, 'competitor_add');
    // 裸发（无关键词）→ 分集团候选挑选流（与群聊同步，2026-10-25）
    if (!kw && typeof deps.getCompetitorCandidates === 'function') {
      const candidates = await deps.getCompetitorCandidates(identity.userId, targetCtx.hotelId);
      const listText = fmtCompetitorPickList(candidates, cur, targetCtx.hotelName);
      if ((candidates?.rows || []).length) {
        rememberSingleMenu(frameInfo?.botId, wecomUserid, candidates.rows, {
          action: 'competitor_add_pick',
          pendingAction: null,
          targetHotelId: targetCtx.hotelId,
          targetHotelName: targetCtx.hotelName,
          competitorRows: cur.rows,
          competitorLimit: cur.competitorLimit,
        });
      }
      return { kind: 'reply', content: listText };
    }
    const providerInfo = parseCompetitorSearchProvider(kw);
    // 仅输入了渠道前置（如「添加竞对 携程」或「添加竞对 3」）→ 锁定渠道，引导输入店名地标
    if (providerInfo.providerId && !providerInfo.cleanKw) {
      rememberSingleMenu(frameInfo?.botId, wecomUserid, [], {
        action: 'competitor_add_kw',
        pendingAction: null,
        targetHotelId: targetCtx.hotelId,
        targetHotelName: targetCtx.hotelName,
        competitorRows: cur.rows,
        competitorLimit: cur.competitorLimit,
        providerId: providerInfo.providerId,
        providerLabel: providerInfo.providerLabel,
      });
      return {
        kind: 'reply',
        content: [
          `📍 已锁定渠道：${providerInfo.providerLabel}（${providerInfo.providerId === 'ctrip' ? '亚朵、如家及单体酒店' : providerInfo.providerId === 'huazhu' ? '全季、汉庭、桔子等' : '维也纳、丽枫、喆啡等'}）`,
          '',
          '**请输入分店名称或地标关键词：**',
          '👉 例如：八大街、高铁站、方特',
        ].join('\n'),
      };
    }
    const searchKw = providerInfo.cleanKw || kw;
    const searchProvider = providerInfo.providerId || undefined;
    const r = await deps.searchHotelRows(identity.userId, searchKw, targetCtx.hotelId, searchProvider);
    if (r?.ok) {
      rememberSingleMenu(frameInfo?.botId, wecomUserid, r.rows, {
        action: 'competitor_add',
        pendingAction: null,
        targetHotelId: targetCtx.hotelId,
        targetHotelName: targetCtx.hotelName,
        competitorRows: cur.rows,
        providerLabel: providerInfo.providerLabel,
      });
    }
    return { kind: 'reply', content: fmtCompetitorAddSearchList(r, searchKw, cur, targetCtx.hotelName, providerInfo.providerLabel) };
  }

  if (intent === 'competitor_remove') {
    // 企微二期 P0-4:列配置圈→序号→二次确认→写剩余集(会话选中店或名下第一家)
    if (typeof deps.getMonitorCompetitors !== 'function' || typeof deps.listUserHotels !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const hotels = await deps.listUserHotels(identity.userId);
    if (!hotels || !hotels.length) {
      return { kind: 'reply', content: '你还没有监控中的门店，请先发「添加酒店」或到 App 添加。' };
    }
    const picked = sess?.current != null ? sess.rows[sess.current] : null;
    const target = picked || hotels[0];
    const targetCtx = { hotelId: target.hotelId, hotelName: target.hotelName || target.hotelId };
    const cur = await deps.getMonitorCompetitors(identity.userId, targetCtx.hotelId);
    const gate = fmtCompetitorGate(cur);
    if (gate) return { kind: 'reply', content: gate };
    if (!cur.rows.length) {
      return { kind: 'reply', content: `「${targetCtx.hotelName}」的竞争圈还没有对手，发送「添加竞对」从周边候选圈选，或「添加竞对 关键词」搜索。\n💡 也可发位置消息或报最近一家华住系酒店名（如「附近 全季××店」）查周边。` };
    }
    if (cur.rows.length === 1) {
      const c = cur.rows[0];
      rememberSingleMenu(frameInfo?.botId, wecomUserid, cur.rows, {
        action: null,
        pendingAction: {
          type: 'competitor_remove',
          userId: identity.userId,
          hotelId: targetCtx.hotelId,
          hotelName: targetCtx.hotelName,
          competitorHotelId: c.hotelId,
          competitorName: c.name,
          remainingRows: [],
        },
      });
      return { kind: 'reply', content: fmtCompetitorRemoveConfirm(c.name, targetCtx.hotelName) };
    }
    rememberSingleMenu(frameInfo?.botId, wecomUserid, cur.rows, {
      action: 'competitor_remove',
      pendingAction: null,
      targetHotelId: targetCtx.hotelId,
      targetHotelName: targetCtx.hotelName,
    });
    return { kind: 'reply', content: fmtCompetitorRemovePickList(cur, targetCtx.hotelName) };
  }

  // 飞书专属免密登录链接（2026-10-27 升级）：
  // 携带 userId + openId 的 HMAC 专属签名，24 小时内多次点击均可无感进入，仅限飞书客户端内打开。
  if (/^(登录|网页版?|h5|打开网页)[!！。~]?$/i.test(text)) {
    if (typeof deps.createMagicLoginToken !== 'function') {
      return { kind: 'reply', content: '暂不支持该指令。' };
    }
    const openId = identity.feishuOpenId || identity.openId || '';
    const magic = await deps.createMagicLoginToken(identity.userId, { openId });
    if (!magic?.ok || !magic?.url) {
      return { kind: 'reply', content: '登录链接生成失败，请稍后再试。' };
    }
    const expireHours = Math.round((magic.expiresInMin || 1440) / 60);
    return { kind: 'reply', content: [
      '**🔑 网页版专属免密登录**',
      '',
      `👉 [点击打开 HotelRadar 网页版](${magic.url})`,
      '',
      `🛡️ 专属安全链接，仅限在飞书客户端内打开；${expireHours} 小时内可反复点击进入，过期可重新发送「登录」。`,
    ].join('\n') };
  }

  // 单聊 help 回文字帮助(方案 D 卡片交互已回退:企微事件帧回应仅支持
  // update_template_card、推送通道渲染方言与流式不一致,交互体验不过关,
  // 2026-10-11 用户拍板回归纯关键词)。
  if (intent === 'help') {
    return { kind: 'reply', content: singleHelpText() };
  }
  if (intent === 'unknown') {
    // 引导语+全量帮助(与群聊 unknownHint 同构;群用 renderUnknownText 拼 catalog 版,单聊拼人话版)
    return { kind: 'reply', content: `🤔 没太听懂，你可以这样说：\n${singleHelpText()}` };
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
  if (block != null) {
    const hint = await ctripQueryHint(deps, identity.userId, targetCtx.hotelId, intent);
    // 免密深链上下文（2026-10-27）：带上单聊用户身份，点「查看完整建议报告」直接落地
    const linkCtx = {
      hotelId: targetCtx.hotelId,
      userId: identity.userId,
      openId: identity.feishuOpenId || identity.openId || identity.wecomUserid || '',
    };
    return { kind: 'reply', content: await appendIntentDetailLink(block + hint, intent, linkCtx) };
  }
  if (intent === 'myhotels') return { kind: 'reply', content: fmtMyHotels(hotels) };
  return { kind: 'reply', content: singleHelpText() };
}
