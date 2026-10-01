// src/aibot/commandRouter.mjs
// 群消息命令路由:解析「@机器人 <指令>」→ 查依赖 → 生成回复。
// 纯函数核心(handleAibotCommand + 注入 deps),守护进程负责接线与发送,
// 这里只决定「回什么」,不做 IO 细节 —— 可单测、可复用。

import { isBindingCodeValid } from './bindingCode.mjs';
import { buildAliasMap, renderHelpText, renderUnknownText } from './catalog.mjs';
import { displayWidth, padEnd, relTime, truncateLines } from './replyFormat.mjs';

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
  'chat_hotels',
  'switch',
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
function helpText() {
  return renderHelpText();
}

// 没听懂:列出完整可用指令(与「帮助」同一份菜单),避免用户不知道还能说什么
function unknownHint() {
  return renderUnknownText('🤔 没太听懂你的意思，可用指令如下：');
}

// 房型状态图标:库里是中文枚举,直接沿用,并给紧张类加警示
const STOCK_ICON = { 充足: '', 偏少: '⚠️', 紧张: '⚠️', 售罄: '🔴' };

// 两列对齐:名称补齐到同宽,价格/状态从同一列开始。
// 名称超过 16 显示宽时不再补空格,避免把价格推到屏幕外。
function alignNameValue(pairs, { maxName = 16 } = {}) {
  const rows = pairs.filter(([, value]) => value !== '' && value != null);
  if (!rows.length) return [];
  const width = Math.min(maxName, Math.max(...rows.map(([name]) => displayWidth(name))));
  return rows.map(([name, value]) => `  ${padEnd(name, width)}  ${value}`);
}

// 房型明细:名称 / 库存状态 / 价格,三列按显示宽度对齐
function roomLines(rooms, limit = 8) {
  const list = (rooms || []).slice(0, limit);
  if (!list.length) return [];
  const cells = list.map((r) => {
    const name = String(r.name || '未命名');
    const icon = STOCK_ICON[r.status] || '';
    const stock = [r.status || '', r.stock != null ? `剩 ${r.stock}` : ''].filter(Boolean).join(' ');
    const stockCell = stock ? `${icon} ${stock}`.trim() : '';
    const price = `¥${r.minPrice ?? '-'}`;
    return { name, stockCell, price };
  });
  const nameWidth = Math.min(16, Math.max(...cells.map((c) => displayWidth(c.name))));
  const stockWidth = Math.max(...cells.map((c) => displayWidth(c.stockCell)));
  return cells.map((c) => {
    const stock = c.stockCell ? `${padEnd(c.stockCell, stockWidth)}  ` : '';
    return `  ${padEnd(c.name, nameWidth)}  ${stock}${c.price}`;
  });
}

function fmtPriceBlock(p, binding) {
  const hotel = binding?.hotelName || p?.hotelName || '';
  if (!p) {
    return [`📊 今日价格${hotel ? ` · ${hotel}` : ''}`, '─'.repeat(20), '暂无今日价格数据（可能尚未采集）。'].join('\n');
  }
  const rooms = p.rooms || [];
  const tightCount = rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length;
  const summary = [
    `最低价   ¥${p.minPrice ?? '-'}`,
    `房型 ${rooms.length} 个${tightCount ? ` · 紧张 ${tightCount}` : ''}`,
  ];
  const detail = roomLines(rooms);
  return truncateLines([
    `📊 今日价格 · ${hotel || '本店'}`,
    '─'.repeat(20),
    ...summary,
    ...(detail.length ? ['', '🏷️ 房型明细', ...detail] : []),
  ].join('\n'));
}

// 竞对行:店名对齐,价格与差价跟在同一列
function competitorLines(rows) {
  const mine = rows[0]?.mine;
  return alignNameValue(rows.map((r) => {
    const name = String(r.name || '未命名');
    const price = r.minPrice != null ? `¥${r.minPrice}` : '—';
    let diff = '';
    if (mine != null && r.minPrice != null) {
      const d = Math.round(r.minPrice - mine);
      diff = d > 0 ? `高 ¥${d}` : d < 0 ? `低 ¥${Math.abs(d)}` : '持平';
    }
    return [name, [price, diff].filter(Boolean).join('  ')];
  }), { maxName: 18 });
}

function fmtCompetitorBlock(c, binding) {
  const hotel = binding?.hotelName || '';
  const rows = (c?.rows || []).slice(0, 6);
  const head = `📊 竞对比价${hotel ? ` · ${hotel}` : ''}`;
  if (!rows.length) return [head, '─'.repeat(20), '暂无竞对比价数据。'].join('\n');
  const mine = rows[0]?.mine;
  return truncateLines([
    head,
    '─'.repeat(20),
    ...(mine != null ? [`我方最低   ¥${mine}`, ''] : []),
    '🏨 周边竞对',
    ...competitorLines(rows),
  ].join('\n'));
}

function fmtAlertsBlock(alerts, binding) {
  const hotel = binding?.hotelName || '';
  const head = `🔔 最近告警${hotel ? ` · ${hotel}` : ''}`;
  if (!alerts?.length) return [head, '─'.repeat(20), '✅ 最近无告警。'].join('\n');
  const icon = { high: '🔴', medium: '🟡', low: '🟢' };
  const lines = alerts.slice(0, 5).map((a) => {
    const when = a.sentAt ? `   ${relTime(a.sentAt)}` : '';
    return `  ${icon[a.severity] || '⚪'} ${a.title || '告警'}${when}`;
  });
  return truncateLines([head, '─'.repeat(20), ...lines].join('\n'));
}

function fmtMyHotels(hotels) {
  const head = '🏨 我的酒店';
  if (!hotels?.length) return [head, '─'.repeat(20), '暂无监控中的酒店。'].join('\n');
  const lines = alignNameValue(hotels.map((h, i) => {
    const name = `${i + 1}. ${h.hotelName || h.hotelId || ''}`;
    return [name, h.minPrice ? `¥${h.minPrice}` : '—'];
  }), { maxName: 20 });
  return truncateLines([
    head,
    '─'.repeat(20),
    ...lines,
    '',
    '💡 在对应店的群里提问，查的就是那家店',
  ].join('\n'));
}

// 数据缺失时的统一话术:不让用户面对空白
function noData(icon, title, hotel, reason = '可能尚未采集数据') {
  return [`${icon} ${title}${hotel ? ` · ${hotel}` : ''}`, '─'.repeat(20), `暂无数据（${reason}）。`].join('\n');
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
  if (!o) return noData('📊', '今日概览', hotel);
  const roomLine = `房型 ${o.roomCount ?? 0} 个${o.soldOutCount ? ` · 售罄 ${o.soldOutCount}` : ''}${o.tightCount ? ` · 紧张 ${o.tightCount}` : ''}`;
  const alertLine = o.alertCount > 0 ? `今日告警 ${o.alertCount} 条` : '今日无告警 ✅';
  const topLine = o.alertCount > 0 && o.topAlert
    ? `${o.topAlert.severity === 'high' ? '🔴' : o.topAlert.severity === 'low' ? '🟢' : '🟡'} ${o.topAlert.title}`
    : '';
  return truncateLines([
    `📊 今日概览 · ${hotel || '本店'}`,
    '─'.repeat(20),
    `最低价   ${o.minPrice ? `¥${Math.round(o.minPrice)}` : '—'}`,
    roomLine,
    alertLine,
    ...(topLine ? ['', topLine] : []),
    '',
    '💡 回复「价格」看房型明细，回复「建议」看调价建议',
  ].join('\n'));
}

function fmtFutureBlock(f, binding, days) {
  const hotel = binding?.hotelName || f?.hotelName || '';
  const title = `未来 ${days || 7} 天走势`;
  const list = (f?.days || []).filter((d) => d && d.date);
  if (!list.length) return noData('📈', title, hotel);
  const lines = list.map((d, i) => {
    const prev = i > 0 ? list[i - 1].minPrice : null;
    const price = d.minPrice ? `¥${Math.round(d.minPrice)}` : '—';
    const arrow = trendArrow(d.minPrice, prev);
    return `  ${shortDate(d.date)}   ${price}${arrow ? `   ${arrow}` : ''}`;
  });
  return truncateLines([
    `📈 ${title} · ${hotel || '本店'}`,
    '─'.repeat(20),
    ...lines,
    '',
    '💡 ↑↓ 为相对前一天的变化',
  ].join('\n'));
}

function fmtStockBlock(p, binding) {
  const hotel = binding?.hotelName || p?.hotelName || '';
  const rooms = p?.rooms || [];
  if (!rooms.length) return noData('🏷️', '今日房态', hotel);
  const soldOut = rooms.filter((r) => r.status === '售罄').length;
  const tight = rooms.filter((r) => r.status === '紧张' || r.status === '偏少').length;
  const summary = [
    soldOut ? `🔴 售罄 ${soldOut} 个` : '',
    tight ? `⚠️ 紧张 ${tight} 个` : '',
    !soldOut && !tight ? '✅ 全部房型库存充足' : '',
  ].filter(Boolean);
  return truncateLines([
    `🏷️ 今日房态 · ${hotel || '本店'}`,
    '─'.repeat(20),
    ...summary,
    '',
    '房型明细',
    ...roomLines(rooms),
  ].join('\n'));
}

// 剥掉文案里自带的「建议：/建议: 」前缀:库里 action 字段常已带前缀,
// 渲染时原本会变成「建议动作：建议：…」的重复
function stripAdvicePrefix(text) {
  return String(text ?? '').trim().replace(/^建议\s*[：:]\s*/, '');
}

function fmtAdviceBlock(a, binding) {
  const hotel = binding?.hotelName || a?.hotelName || '';
  if (!a) return noData('🤖', 'AI 建议', hotel, '尚未生成建议');
  // 只输出有内容的段落,避免空标题堆砌
  const sections = [
    ['定价参考', a.summary],
    ['趋势', a.trend],
    ['库存', a.inventory],
    ['建议动作', stripAdvicePrefix(a.action)],
  ].filter(([, v]) => v != null && String(v).trim() !== '');
  if (!sections.length) return noData('🤖', 'AI 建议', hotel, '尚未生成建议');
  const body = [];
  sections.forEach(([label, value], i) => {
    if (i > 0) body.push('');
    body.push(`${label}：${String(value).trim()}`);
  });
  return truncateLines([
    `🤖 AI 建议 · ${hotel || '本店'}`,
    '─'.repeat(20),
    ...body,
    '',
    a.generatedAt ? `💡 基于${relTime(a.generatedAt)}的采集数据` : '💡 建议仅供参考',
  ].join('\n'));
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
  const head = '🏨 本群已绑定门店';
  if (!ordered.length) {
    return ['ℹ️ 本群尚未绑定酒店', '─'.repeat(20), '在 App「我的 → 智能机器人与群通知」生成口令后，发送：绑定 <口令>'].join('\n');
  }
  const current = currentOf(list);
  const lines = ordered.map((b, i) => {
    const name = b.hotelName || b.hotelId || '未命名门店';
    const isCurrent = b === current;
    return `  ${i + 1}. ${name}${isCurrent ? '  ← 当前' : ''}`;
  });
  const footer = ordered.length > 1
    ? '💡 切换：@机器人 切换 <序号>'
    : '💡 一个群可绑定多家门店，在 App 为本店生成口令后发送「绑定 <口令>」';
  return truncateLines([head, '─'.repeat(20), ...lines, '', footer].join('\n'));
}

// ---- 主路由 ----
export async function handleAibotCommand(frameInfo, deps) {
  try {
    const body = frameInfo?.frame?.body;
    if (!body || body.chattype !== 'group') return HANDLER_NO_REPLY;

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

    // 帮助与绑定指令:任何群可用
    if (cmd === 'help') return { kind: 'reply', content: helpText() };

    // 未识别的表达:先给「没听懂 + 常见用法」引导。
    // (批次 5 会在这里接 LLM 意图兜底,失败仍回落本文案)
    if (cmd === 'unknown') {
      return { kind: 'reply', content: unknownHint() };
    }

    if (cmd === 'bind' || cmd === 'bind_usage') {
      if (cmd === 'bind_usage') {
        return { kind: 'reply', content: ['📌 绑定本群', '─'.repeat(20), '用法：绑定 <口令>', '口令在 App「我的 → 智能机器人与群通知」生成'].join('\n') };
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
          'ℹ️ 本群尚未绑定酒店',
          '─'.repeat(20),
          '1. 打开 App「我的 → 智能机器人与群通知」',
          '2. 选择本店并生成口令',
          '3. 在本群发送：绑定 <口令>',
        ].join('\n'),
      };
    }

    // 带序号时一次性指定门店(不改变当前门店);序号越界则提示范围
    let binding = currentOf(chatBindings);
    if (slots.index != null && ['chat_hotels', 'switch'].indexOf(cmd) === -1) {
      const picked = pickByIndex(chatBindings, slots.index);
      if (!picked) return { kind: 'reply', content: outOfRangeHint(chatBindings) };
      binding = picked;
    }

    switch (cmd) {
      case 'overview': {
        const o = typeof deps.getOverview === 'function' ? await deps.getOverview(binding.hotelId) : null;
        return { kind: 'reply', content: fmtOverviewBlock(o, binding) };
      }
      case 'price': {
        const p = await deps.getTodayPrice(binding.hotelId);
        return { kind: 'reply', content: fmtPriceBlock(p, binding) };
      }
      case 'future': {
        const days = slots.days || 7;
        const f = typeof deps.getFuturePrices === 'function' ? await deps.getFuturePrices(binding.hotelId, days) : null;
        return { kind: 'reply', content: fmtFutureBlock(f, binding, days) };
      }
      case 'stock': {
        const p = await deps.getTodayPrice(binding.hotelId);
        return { kind: 'reply', content: fmtStockBlock(p, binding) };
      }
      case 'advice': {
        const a = typeof deps.getAdvice === 'function' ? await deps.getAdvice(binding.hotelId) : null;
        return { kind: 'reply', content: fmtAdviceBlock(a, binding) };
      }
      case 'competitor': {
        const c = await deps.getCompetitorCompare(binding.hotelId);
        return { kind: 'reply', content: fmtCompetitorBlock(c, binding) };
      }
      case 'alerts': {
        const alerts = await deps.getRecentAlerts(binding.hotelId, 5);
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
      case 'unbind': {
        await deps.deactivateBinding(binding);
        return {
          kind: 'reply',
          content: [
            '✅ 已解绑本群',
            '─'.repeat(20),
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
          '⚠️ 操作未完成：该门店或该群已存在绑定',
          '─'.repeat(20),
          '• 若门店已在其他群绑定：请先在原群发送「解绑」',
          '• 若本群已绑定该店：回复「本群酒店」查看',
        ].join('\n'),
      };
    }
    return { kind: 'reply', content: '😥 指令执行出现错误，请稍后再试。' };
  }
}
