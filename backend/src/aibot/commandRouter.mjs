// src/aibot/commandRouter.mjs
// 群消息命令路由:解析「@机器人 <指令>」→ 查依赖 → 生成回复。
// 纯函数核心(handleAibotCommand + 注入 deps),守护进程负责接线与发送,
// 这里只决定「回什么」,不做 IO 细节 —— 可单测、可复用。

import { isBindingCodeValid } from './bindingCode.mjs';
import { buildAliasMap, renderHelpText } from './catalog.mjs';
import { relTime, truncateLines } from './replyFormat.mjs';

export const HANDLER_NO_REPLY = Symbol('NO_REPLY');

// 路由实际处理的意图白名单(独立声明,不从 catalog 推导 —— 如此
// aibotCatalog.test.mjs 才能真正检出「文案声明了但路由没实现」的漂移)。
// 新增指令时必须同步:本集合 + 下方 switch + catalog.INTENTS。
export const HANDLED_INTENT_KEYS = new Set([
  'price',
  'competitor',
  'alerts',
  'myhotels',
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

// 指令识别:别名表由 catalog 派生(单一事实来源),只收已实现意图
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

export function parseCommand(input) {
  const text = String(input || '').trim();
  if (!text) return { cmd: 'help' };

  // 绑定指令容错解析:
  // 含「绑定/关联」→ 从整句中抽取口令(容忍冒号/无空格/中文说明混杂)
  // 只有口令没有关键词(用户直接甩一个口令)→ 也按绑定处理,别让用户卡住
  const hasBindKeyword = /(?:绑定|关联)/.test(text);
  if (hasBindKeyword) {
    const code = extractCodeLoose(text);
    if (!code) return { cmd: 'bind_usage' };
    return { cmd: 'bind', code };
  }
  const bareCode = extractCodeLoose(text);
  if (bareCode && /^\s*(?:HR[-_\s]?)?[A-Za-z0-9]{6}\s*$/i.test(text)) {
    return { cmd: 'bind', code: bareCode };
  }

  const head = text.split(/[\s:：,，]+/)[0];
  const cmd = COMMAND_ALIASES.get(head);
  if (cmd) {
    if (cmd === 'bind') { // 别名命中但无参数(上面已处理带参形态)
      return { cmd: 'bind_usage' };
    }
    return { cmd };
  }
  return { cmd: 'help' };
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

// 房型状态图标:库里是中文枚举,直接沿用,并给紧张类加警示
const STOCK_ICON = { 充足: '', 偏少: '⚠️', 紧张: '⚠️', 售罄: '🔴' };

// 房型明细行
// 手机窄屏下「大片补空格」比不对齐更难读,故不做列对齐,
// 改成紧凑三段的固定 2 空格分隔:名称 / 库存状态 / 价格。
function roomLines(rooms, limit = 8) {
  const list = (rooms || []).slice(0, limit);
  if (!list.length) return [];
  return list.map((r) => {
    const name = String(r.name || '未命名');
    const icon = STOCK_ICON[r.status] || '';
    const stock = [r.status || '', r.stock != null ? `剩 ${r.stock}` : ''].filter(Boolean).join(' ');
    const stockCell = stock ? `${icon} ${stock}`.trim() : '';
    const price = `¥${r.minPrice ?? '-'}`;
    return `  ${[name, stockCell, price].filter(Boolean).join('  ')}`;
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

// 竞对行:名称 + 价格 + 相对我方差价(同样不做列对齐)
function competitorLines(rows) {
  const mine = rows[0]?.mine;
  return rows.map((r) => {
    const name = String(r.name || '未命名');
    const price = r.minPrice != null ? `¥${r.minPrice}` : '—';
    let diff = '';
    if (mine != null && r.minPrice != null) {
      const d = Math.round(r.minPrice - mine);
      diff = d > 0 ? `比我们高 ¥${d}` : d < 0 ? `比我们低 ¥${Math.abs(d)}` : '与我们持平';
    }
    return `  ${[name, price, diff].filter(Boolean).join('  ')}`;
  });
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
  // 酒店名长短差异大,不做列对齐(中文名一超宽就会错位),价格直接跟名后
  const lines = hotels.map((h, i) => {
    const name = String(h.hotelName || h.hotelId || '');
    return `  ${i + 1}. ${name}   ${h.minPrice ? `¥${h.minPrice}` : '—'}`;
  });
  return truncateLines([
    head,
    '─'.repeat(20),
    ...lines,
    '',
    '💡 在对应店的群里提问，查的就是那家店',
  ].join('\n'));
}

// ---- 主路由 ----
export async function handleAibotCommand(frameInfo, deps) {
  try {
    const body = frameInfo?.frame?.body;
    if (!body || body.chattype !== 'group') return HANDLER_NO_REPLY;

    const text = extractMentionText(body.text?.content);
    if (!text) return HANDLER_NO_REPLY;

    const { cmd, code } = parseCommand(text);
    const chatid = body.chatid;

    // 帮助与绑定指令:任何群可用
    if (cmd === 'help') return { kind: 'reply', content: helpText() };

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
      return {
        kind: 'reply',
        content: [
          `✅ 已绑定「${hotelLabel}」`,
          '',
          '本群将接收该酒店的告警与查询服务。',
          '• 回复「价格」看今日房价',
          '• 回复「指令」查看全部用法',
        ].join('\n'),
      };
    }

    // 其余指令要求群已激活
    const binding = await deps.findActiveByChatid(chatid);
    if (!binding) {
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

    switch (cmd) {
      case 'price': {
        const p = await deps.getTodayPrice(binding.hotelId);
        return { kind: 'reply', content: fmtPriceBlock(p, binding) };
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
    }
  } catch (err) {
    console.error('[aibot] 指令处理异常:', err.message);
    return { kind: 'reply', content: '😥 指令执行出现错误，请稍后再试。' };
  }
}
