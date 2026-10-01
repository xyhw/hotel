// src/aibot/commandRouter.mjs
// 群消息命令路由:解析「@机器人 <指令>」→ 查依赖 → 生成回复。
// 纯函数核心(handleAibotCommand + 注入 deps),守护进程负责接线与发送,
// 这里只决定「回什么」,不做 IO 细节 —— 可单测、可复用。

import { isBindingCodeValid } from './bindingCode.mjs';

export const HANDLER_NO_REPLY = Symbol('NO_REPLY');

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
const COMMAND_ALIASES = [
  ['price', ['价格', '今日价格', '价格?', '多少钱']],
  ['competitor', ['竞对', '竞对价格', '竞争对手', '比价']],
  ['alerts', ['告警', '最新告警', '预警']],
  ['myhotels', ['我的酒店', '酒店列表', '我的店']],
  ['bind', ['绑定', '关联']],
  ['unbind', ['解绑', '解除绑定']],
  ['help', ['帮助', '指令', '怎么用', '你能干什么']],
];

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
  for (const [cmd, aliases] of COMMAND_ALIASES) {
    if (aliases.includes(head)) {
      if (cmd === 'bind') { // 别名命中但无参数(上面已处理带参形态)
        return { cmd: 'bind_usage' };
      }
      return { cmd };
    }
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
const HELP_TEXT = [
  '📋 HotelRadar 机器人指令:',
  '• `价格` — 本店今日各房型最低价',
  '• `竞对` — 竞对酒店最新比价',
  '• `告警` — 最近 5 条告警',
  '• `我的酒店` — 我的监控酒店列表',
  '• `绑定 <口令>` — 首次接入本群(口令在 HotelRadar「我的 → 消息通知」生成)',
  '• `解绑` — 解除本群与本店的绑定',
  '• `帮助` — 指令列表',
].join('\n');

function fmtPriceBlock(p) {
  if (!p) return '暂无今日价格数据(可能尚未采集)。';
  const lines = [`**${p.hotelName}** 今日价格:`];
  const rooms = (p.rooms || []).slice(0, 8);
  if (!rooms.length) return `${p.hotelName}:暂无房型数据。`;
  for (const r of rooms) {
    lines.push(`• ${r.name}:¥${r.minPrice ?? '-'}`);
  }
  if (p.minPrice) lines.push(`最低 **¥${p.minPrice}**`);
  return lines.join('\n');
}

function fmtCompetitorBlock(c) {
  if (!c?.rows?.length) return '暂无竞对比价数据。';
  const lines = ['竞对最新比价:'];
  for (const r of c.rows.slice(0, 6)) {
    const diff = r.minPrice != null && r.mine != null ? ` (我 ¥${r.mine})` : '';
    lines.push(`• ${r.name}:¥${r.minPrice ?? '-'}${diff}`);
  }
  return lines.join('\n');
}

function fmtAlertsBlock(alerts) {
  if (!alerts?.length) return '✅ 最近无告警。';
  const icon = { high: '🔴', medium: '🟡', low: '🟢' };
  const lines = ['最近告警:'];
  for (const a of alerts.slice(0, 5)) {
    lines.push(`${icon[a.severity] || '⚪'} ${a.title}`);
  }
  return lines.join('\n');
}

function fmtMyHotels(hotels) {
  if (!hotels?.length) return '暂无监控中的酒店。';
  const lines = ['我的酒店:'];
  hotels.forEach((h, i) => {
    const price = h.minPrice ? ` ¥${h.minPrice}` : '';
    lines.push(`${i + 1}. ${h.hotelName}${price}`);
  });
  lines.push('💡 在对应店的群里提问,查的就是那家店');
  return lines.join('\n');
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
    if (cmd === 'help') return { kind: 'reply', content: HELP_TEXT };

    if (cmd === 'bind' || cmd === 'bind_usage') {
      if (cmd === 'bind_usage') {
        return { kind: 'reply', content: '用法:`绑定 <口令>`。口令请在 HotelRadar「我的 → 消息通知」里生成。' };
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
      return { kind: 'reply', content: `✅ 已绑定「${pending.hotelName || pending.hotelId}」,本群将接收该酒店的告警与查询服务。` };
    }

    // 其余指令要求群已激活
    const binding = await deps.findActiveByChatid(chatid);
    if (!binding) {
      return { kind: 'reply', content: '本群尚未绑定酒店。请先在 HotelRadar「我的 → 消息通知」生成口令,然后发送:`绑定 <口令>`' };
    }

    switch (cmd) {
      case 'price': {
        const p = await deps.getTodayPrice(binding.hotelId);
        return { kind: 'reply', content: fmtPriceBlock(p) };
      }
      case 'competitor': {
        const c = await deps.getCompetitorCompare(binding.hotelId);
        return { kind: 'reply', content: fmtCompetitorBlock(c) };
      }
      case 'alerts': {
        const alerts = await deps.getRecentAlerts(binding.hotelId, 5);
        return { kind: 'reply', content: fmtAlertsBlock(alerts) };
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
        return { kind: 'reply', content: '已解绑本群。如需重新绑定,请在「我的 → 消息通知」生成新口令后发送「绑定 <口令>」。' };
      }
      default:
        return { kind: 'reply', content: HELP_TEXT };
    }
  } catch (err) {
    console.error('[aibot] 指令处理异常:', err.message);
    return { kind: 'reply', content: '指令执行出现错误,请稍后再试。' };
  }
}
