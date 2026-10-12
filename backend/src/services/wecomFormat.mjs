// src/services/wecomFormat.mjs
// 企微消息「按通道分方言」的排版适配层。
// 背景:同一段 markdown 发到企微不同通道,渲染支持度不同:
//   - 群机器人 webhook:支持 markdown 子集(**加粗**、> 引用、`---` 分割线、无序列表)
//   - aibot 长连接(markdown 消息):支持度更弱,`**【xxx】**` 这类「加粗套全角括号」
//     在部分客户端渲染成星号裸字,`---` 分割线也可能错乱。
// 统一约定(方言规范):
//   aibot 方言:标题不带 ** 加粗、用「—」当分割线、行距用单个空行
//   webhook 方言:保留 markdown(**加粗** + ---),webhook 渲染成熟
// 所有出口文案一律先「构造成结构化行」,再由本模块渲染成对应方言,禁止手拼双份文案。

// 分割线:aibot 用全角破折号(--- 在长连接 markdown 里渲染不稳)
export function dividerFor(channel) {
  return channel === 'aibot' ? '—————————' : '---';
}

// 小节标题:webhook 用 **加粗**;aibot 用 emoji 前缀替代加粗(更醒目且不依赖渲染)
// 例:sectionTitle('本店房价', 'aibot') => '🏨 本店房价'
//     sectionTitle('本店房价', 'webhook') => '**【本店房价】**'
export function sectionTitle(title, channel) {
  if (channel === 'aibot') return `📊 ${title}`;
  return `**【${title}】**`;
}

// 大标题(首行):aibot 不用加粗,用 emoji + 空行结构强化层次
export function mainTitle(text, channel) {
  if (channel === 'aibot') return text;
  return `**${text}**`;
}

// 把结构化行渲染成通道方言文本。
// sections: [{ title, emoji, lines: [...] }] 按顺序渲染;每个 section 之间空一行。
// guide:尾部引导语数组(可选,由调用方按通道生成)
export function renderForChannel({ main, meta, sections, tail, channel }) {
  const lines = [];
  if (main) lines.push(mainTitle(main, channel));
  if (meta) lines.push(...(Array.isArray(meta) ? meta : [meta]));
  for (const s of sections || []) {
    if (!s) continue;
    lines.push('');
    if (s.title) lines.push(s.emoji ? `${s.emoji} ${s.title}` : sectionTitle(s.title, channel));
    for (const l of s.lines || []) lines.push(l);
  }
  if (tail && tail.length) {
    lines.push('');
    lines.push(dividerFor(channel));
    lines.push(...tail);
  }
  return lines.join('\n');
}

// ---- aibot 出站适配:长连接 markdown 渲染弱,进站前把高风险语法改写 ----
// 规则(保守,只处理已实证的错乱点):
//   1. `**text**` → text (成对星号包裹去掉;aibot 渲染不稳时显示裸星号)
//   2. 行首 `---` 分割线 → `—————————`
//   3. 行首 `- ` 列表项 → `· `(aibot 对无序列表渲染不一致,中点更稳)
// 本函数只做格式改写,不改内容语义;调用方仍按 aibot 方言构造文案时无需经过此函数。
export function formatForAibot(content) {
  if (!content) return '';
  return String(content)
    .split('\n')
    .map((line) => {
      let l = line;
      // 成对 ** 去除:仅当整段由 ** 开头且行内能配对时
      l = l.replace(/\*\*([^*]+)\*\*/g, '$1');
      // 行首 --- 分割线改写
      if (/^-{3,}\s*$/.test(l)) return '—————————';
      // 行首 - 列表改中点
      l = l.replace(/^-\s+/, '· ');
      return l;
    })
    .join('\n');
}


// ---- webhook 出站适配:webhook markdown 渲染成熟,基本透传 ----
// 仅兜底:去掉 markdown 之外的转义符、保证换行统一。当前为透传,留作演进点。
export function formatForWebhook(content) {
  if (!content) return '';
  return String(content).replace(/\r\n/g, '\n');
}
