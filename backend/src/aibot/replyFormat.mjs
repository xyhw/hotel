// src/aibot/replyFormat.mjs
// 群内回复的统一排版工具。
// 设计约束:企微群消息的 markdown 渲染不稳定(表格/多级标题常失效),
// 故版式只依赖纯文本手段 —— 等宽对齐、分隔线、图标。
// 所有函数为纯函数,便于单测;不做 IO。

// 单条回复最大行数:超出后截断,避免手机端刷屏(细则见 spec 4.2)。
// 30 行 ≈ 手机 1.5 屏:覆盖「价格」(8 房型表+摘要+解读 ≈18 行)等核心查询不破表;
// 日报推送同量级已验证通道无压力。曾设 15:核心查询被拦腰截断还引导去 App,
// 违背机器人直接看结果的初衷(真机反馈 2026-10-11)。
export const MAX_LINES = 30;
// 分隔线默认宽度
const DEFAULT_DIVIDER_WIDTH = 20;
// 键值对之间的最小间隔
const KV_GAP = '  ';

// ---- 显示宽度 ----

// CJK 统一表意文字、全角标点、常见 emoji 记 2 宽;ASCII 记 1 宽。
// 仅用于对齐估算,不需要覆盖全部 Unicode 区段。
function isWide(code) {
  return (
    (code >= 0x1100 && code <= 0x115f) // 韩文字母
    || (code >= 0x2e80 && code <= 0x303e) // CJK 部首 / 标点
    || (code >= 0x3041 && code <= 0x33ff) // 假名 / CJK 兼容
    || (code >= 0x3400 && code <= 0x4dbf) // CJK 扩展 A
    || (code >= 0x4e00 && code <= 0x9fff) // CJK 基本区
    || (code >= 0xa000 && code <= 0xa4cf) // 彝文
    || (code >= 0xac00 && code <= 0xd7a3) // 韩文音节
    || (code >= 0xf900 && code <= 0xfaff) // CJK 兼容表意
    || (code >= 0xfe30 && code <= 0xfe6f) // CJK 兼容形式
    || (code >= 0xff00 && code <= 0xff60) // 全角字符
    || (code >= 0xffe0 && code <= 0xffe6) // 全角符号
    || (code >= 0x1f300 && code <= 0x1f9ff) // emoji 主体
    || (code >= 0x2600 && code <= 0x27bf) // 杂项符号 / 装饰
  );
}

// 单字符显示宽度
// 零宽字符必须先判:emoji 的变体选择符(U+FE0F)、零宽连接符(U+200D)、
// 组合附加符号都是 0 宽,若按 1 算会让「⚠️」这类图标宽度虚增 1,破坏对齐。
function charWidth(code) {
  if (code === 0xfe0f || code === 0xfe0e || code === 0x200d) return 0;
  if (code >= 0x0300 && code <= 0x036f) return 0; // 组合附加符号
  return isWide(code) ? 2 : 1;
}

// 字符串在等宽终端/企微里的估算显示宽度
export function displayWidth(str) {
  const s = String(str ?? '');
  let width = 0;
  for (const ch of s) {
    width += charWidth(ch.codePointAt(0));
  }
  return width;
}

// 按显示宽度右补空格;已超宽则原样返回(绝不截断,避免丢字)
export function padEnd(str, width) {
  const s = String(str ?? '');
  const pad = Number(width) - displayWidth(s);
  return pad > 0 ? s + ' '.repeat(pad) : s;
}

// ---- 基础元素 ----

// 按显示宽度截断长文本(店名等):超出加省略号。
// 用途:企微手机一屏约 44 显示宽,长店名(如「维也纳酒店（5.0深化版平顶山卫东区万达广场店）」=46 宽)
// 会把表格/列表撑出屏,表格列还会自动折行破坏对齐。
// 规则:超宽则保留 maxWidth-1,末尾加「…」;按码点切,不劈开代理对。
export function clipText(str, maxWidth) {
  const s = String(str ?? '');
  const max = Number(maxWidth);
  if (!Number.isFinite(max) || max <= 0) return s;
  if (displayWidth(s) <= max) return s;
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = charWidth(ch.codePointAt(0));
    if (w + cw > max - 1) break;
    out += ch;
    w += cw;
  }
  return `${out}…`;
}

export function divider(width = DEFAULT_DIVIDER_WIDTH) {
  return '─'.repeat(Math.max(1, Number(width) || DEFAULT_DIVIDER_WIDTH));
}

// 金额:缺失/非法统一为破折号,避免群里出现「¥0」误导
export function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return `¥${Math.round(n)}`;
}

// 百分比:正数带 +,缺失为破折号
// 注:Number(null)===0,故 null/undefined/空串必须先显式拦截,否则会误报「0%」
export function percent(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '0%';
  const rounded = Math.round(n * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

// 相对时间:群里更关心「多久前」而不是绝对时间戳
export function relTime(date, now = new Date()) {
  if (!date) return '—';
  const then = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(then.getTime())) return '—';
  const diffMs = now.getTime() - then.getTime();
  if (diffMs < 60_000) return '刚刚';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

// ---- 组合元素 ----

// 键值对齐块:按最长标签补齐。空值行跳过(不输出「竞对均价  —」这类噪音)。
export function kvRows(rows) {
  const items = (Array.isArray(rows) ? rows : [])
    .map((row) => (Array.isArray(row) ? row : [row?.label, row?.value]))
    .filter(([, value]) => value !== '' && value != null)
    .map(([label, value]) => [String(label ?? ''), String(value)]);
  if (!items.length) return '';
  const labelWidth = Math.max(...items.map(([label]) => displayWidth(label)));
  return items.map(([label, value]) => `${padEnd(label, labelWidth)}${KV_GAP}${value}`).join('\n');
}

// 列表块:Markdown 无序列表(- 前缀,企微原生渲染,缩进可部),支持缩进(卡片内层用)
export function bullets(items, { indent = 0 } = {}) {
  const prefix = ' '.repeat(Math.max(0, Number(indent) || 0));
  return (Array.isArray(items) ? items : [])
    .filter((x) => x !== '' && x != null)
    .map((x) => `${prefix}- ${String(x)}`)
    .join('\n');
}

// ---- Markdown 表格基座 ----
// 企微 markdown_v2 支持表格(客户端 4.1.38+):`| a | b |` 三行式。
// 传空行自动省略;单元格内的 `|` 转义为 `\\|`,防店名带竖线破格。
// 表格单元格宽度上限(显示宽):防长店名(如「维也纳酒店（5.0深化版平顶山卫东区万达广场店）」=46 宽)
// 把整行撑出手机屏、并因自动折行破坏列对齐。只截最宽的单元格,最短行仍完整。
const TABLE_CELL_MAX = 22;

export function table(headers, rows, { cellMax = TABLE_CELL_MAX } = {}) {
  const heads = (Array.isArray(headers) ? headers : []).map((h) => String(h ?? ''));
  const body = (Array.isArray(rows) ? rows : []).filter((r) => Array.isArray(r) && r.length);
  if (!heads.length || !body.length) return '';
  const limit = Number.isFinite(Number(cellMax)) && Number(cellMax) > 0 ? Number(cellMax) : Infinity;
  const esc = (v) => clipText(String(v ?? '').replace(/\|/g, '\\|'), limit);
  const line = (cells) => `| ${cells.map(esc).join(' | ')} |`;
  return [
    line(heads),
    `| ${heads.map(() => '---').join(' | ')} |`,
    ...body.map(line),
  ].join('\n');
}

// 卡片骨架:标题行(含门店名) + 分隔线 + 摘要 + 分段 + 页脚。
// 段落间空一行,便于手机端扫读。空段落自动省略,不留多余空行。
export function card({ icon, title, subtitle, summary, sections, footer } = {}) {
  const head = [icon, title].filter(Boolean).join(' ');
  const titleLine = [head, subtitle].filter(Boolean).join(' · ');

  // 正文按「块」组织,块之间空一行;块内行紧贴
  const blocks = [];

  const summaryLines = (Array.isArray(summary) ? summary : [summary]).filter((x) => x !== '' && x != null);
  if (summaryLines.length) blocks.push(summaryLines.join('\n'));

  for (const section of Array.isArray(sections) ? sections : []) {
    const lines = (Array.isArray(section?.lines) ? section.lines : []).filter((x) => x !== '' && x != null);
    const block = [section?.title, ...lines].filter(Boolean);
    if (block.length) blocks.push(block.join('\n'));
  }

  if (footer) blocks.push(String(footer));

  const out = [];
  if (titleLine) {
    out.push(titleLine);
    // 分隔线紧贴标题行,不与正文空行分隔;单行提示不加装饰
    if (blocks.length) out.push(divider());
  }
  blocks.forEach((block, i) => {
    if (i > 0) out.push('');
    out.push(block);
  });
  return out.join('\n');
}

// 行数兜底:超限截断并提示看 App,避免群消息过长
export function truncateLines(text, limit = MAX_LINES) {
  const lines = String(text ?? '').split('\n');
  if (lines.length <= limit) return String(text ?? '');
  return [...lines.slice(0, limit), '…（内容较长，详情请打开 App 查看）'].join('\n');
}
