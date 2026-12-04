// src/aibot/catalog.mjs
// 能力目录:群内帮助文案 / H5 说明书 / docs 手册的唯一事实来源。
// 新增指令只改这里 + commandRouter 的 switch,两处由 aibotCatalog.test.mjs 强制对齐,防文案漂移。
//
// implemented 标记的语义:
//   true  → 路由已支持,会出现在帮助与说明书中
//   false → 已规划但未实现,只登记不展示(避免引导用户到空功能)

// 分组:群内帮助的视觉分区
export const INTENT_GROUPS = [
  { key: 'query', icon: '📊', title: '查询', hint: '需先在群里完成绑定' },
  { key: 'setting', icon: '⚙️', title: '设置', hint: '' },
];

// 全量意图目录
export const INTENTS = [
  // ---- 查询类 ----
  {
    key: 'overview',
    group: 'query',
    label: '概览',
    usage: '概览',
    aliases: ['概览', '日报', '今日概况', '什么情况', '整体情况'],
    desc: '今日整体情况',
    implemented: true,
    primary: true,
    linkHint: true, // 回执带免密深链（h5Links），菜单标 🔗
  },
  {
    key: 'price',
    group: 'query',
    label: '价格',
    usage: '价格',
    aliases: ['价格', '房价', '今日价格', '最低价', '多少钱', '价格?'],
    desc: '今日房型最低价',
    implemented: true,
    primary: true,
  },
  {
    key: 'future',
    group: 'query',
    label: '未来',
    usage: '未来7天',
    aliases: ['未来', '未来7天', '未来价格', '明天', '趋势', '走势'],
    desc: '未来 7 天走势',
    implemented: true,
  },
  {
    key: 'stock',
    group: 'query',
    label: '库存',
    usage: '库存',
    aliases: ['库存', '房态', '剩余', '还有房吗', '售罄'],
    desc: '房型库存房态',
    implemented: true,
  },
  {
    key: 'competitor',
    group: 'query',
    label: '竞对',
    usage: '竞对',
    aliases: ['竞对', '竞对价格', '竞争对手', '比价', '周边'],
    desc: '周边竞对比价',
    implemented: true,
    primary: true,
    linkHint: true,
  },
  {
    key: 'alerts',
    group: 'query',
    label: '告警',
    usage: '告警',
    aliases: ['告警', '预警', '报警', '最新告警'],
    desc: '最近 5 条预警',
    implemented: true,
    primary: true,
    linkHint: true,
  },
  {
    key: 'advice',
    group: 'query',
    label: 'AI建议',
    usage: '建议',
    aliases: ['建议', 'AI建议', '怎么调价', '要不要涨', '实时建议', '实时分析', '最新建议', '重算'],
    desc: 'AI 调价建议',
    implemented: true,
    primary: true,
    linkHint: true,
  },
  {
    key: 'advice_review',
    group: 'query',
    label: '建议复盘',
    usage: '复盘',
    aliases: ['复盘', '建议复盘', '复盘一下', '建议效果'],
    desc: '过去 30 天建议的方向命中率统计',
    implemented: true,
    primary: true,
    linkHint: true,
  },
  {
    key: 'myhotels',
    group: 'query',
    label: '我的酒店',
    usage: '我的酒店',
    aliases: ['我的酒店', '酒店列表', '我的店', '我的门店'],
    desc: '我的监控酒店',
    implemented: true,
  },
  {
    key: 'all_hotels',
    group: 'query',
    label: '全部门店',
    usage: '全部门店',
    aliases: ['全部门店', '所有门店', '门店概览'],
    desc: '一次查看所有门店今日情况',
    implemented: true,
  },

  // ---- 设置类 ----
  {
    key: 'bind',
    group: 'setting',
    label: '绑定',
    usage: '绑定 <口令>',
    aliases: ['绑定', '关联'],
    desc: '接入本群',
    implemented: true,
    primary: true,
    groupOnly: true, // 群专用指令：不出现在单聊菜单
  },
  {
    key: 'unbind',
    group: 'setting',
    label: '解绑',
    usage: '解绑',
    aliases: ['解绑', '解除绑定'],
    desc: '解除本群绑定',
    implemented: true,
    primary: true,
    groupOnly: true,
  },
  {
    key: 'chat_hotels',
    group: 'setting',
    label: '本群酒店',
    usage: '本群酒店',
    aliases: ['本群酒店', '本群门店', '群内酒店', '群内门店'],
    desc: '本群门店列表',
    implemented: true,
    primary: true,
    groupOnly: true,
  },
  {
    key: 'switch',
    group: 'setting',
    label: '切换门店',
    usage: '切换 <序号>',
    aliases: ['切换', '切换门店', '换成', '选门店', '看门店'],
    desc: '切换当前查询门店（单聊多店也可用）',
    implemented: true,
    primary: true,
    // 2026-11-04：单聊多店账号也支持切换（原仅群聊 groupOnly）
    groupOnly: false,
  },
  {
    key: 'notify_every',
    group: 'setting',
    label: '每次采集都播报',
    usage: '每次采集都播报',
    aliases: ['每次采集都播报', '每次采集播报', '每次播报'],
    desc: '每次采集后推送数据报告',
    implemented: true,
  },
  {
    key: 'notify_daily',
    group: 'setting',
    label: '每天一次播报',
    usage: '每天一次播报',
    aliases: ['每天一次播报', '每天播报一次', '每天只播报一次'],
    desc: '每天上午 8 点生成 AI 日报',
    implemented: true,
  },
  {
    key: 'notify_off',
    group: 'setting',
    label: '关闭采集播报',
    usage: '关闭采集播报',
    aliases: ['关闭采集播报', '不播报采集', '只要告警通知'],
    desc: '不播报常规采集，只保留告警',
    implemented: true,
  },
  {
    key: 'alert_setting',
    group: 'setting',
    label: '告警设置',
    usage: '告警设置',
    aliases: ['告警设置', '通知设置', '双通知', '双推', '群+私聊', '仅私聊'],
    desc: '查看或切换全局默认告警通知方式（单聊专属）',
    implemented: true,
  },
  // ---- 操作类（企微二期 P0 新增）----
  {
    key: 'my_plan',
    group: 'setting',
    label: '我的套餐',
    usage: '套餐',
    aliases: ['我的套餐', '套餐', '配额', '额度'],
    desc: '查看当前套餐与配额剩余',
    implemented: true,
  },
  {
    key: 'scrape_now',
    group: 'setting',
    label: '立即采集',
    usage: '采集',
    aliases: ['采集', '立即采集', '采一下', '更新数据', '刷新数据'],
    desc: '立即触发本店数据采集（计套餐日配额）',
    implemented: true,
  },
  {
    key: 'nearby',
    group: 'query',
    label: '附近门店',
    usage: '（直接发送「位置」）',
    aliases: ['附近', '附近门店', '附近酒店', '附近的酒店'],
    desc: '发送位置，看附近华住/锦江门店（各最多 10 家，按距离排序）',
    implemented: true,
  },
  {
    key: 'hotel_add',
    group: 'setting',
    label: '添加酒店',
    usage: '添加酒店',
    aliases: ['添加酒店', '加酒店', '认领酒店', '添加门店', '加门店'],
    desc: '搜索并添加酒店到你的账号（受套餐店数上限）',
    implemented: true,
  },
  {
    key: 'hotel_remove',
    group: 'setting',
    label: '移除酒店',
    usage: '移除酒店',
    aliases: ['移除酒店', '删除酒店', '删酒店', '不要这家了', '移除门店', '删除门店'],
    desc: '从你的账号移除监控酒店（需二次确认）',
    implemented: true,
  },
  {
    key: 'competitor_add',
    group: 'setting',
    label: '添加竞对',
    usage: '添加竞对',
    aliases: ['添加竞对', '加竞对', '圈竞对'],
    desc: '列出周边候选分集团，回复序号即可加入（可多选；也可带关键词搜索）',
    tip: '候选来自本店位置周边 10km；位置不准时可发位置消息或报最近一家华住系酒店名反查',
    implemented: true,
  },
  {
    key: 'competitor_remove',
    group: 'setting',
    label: '移除竞对',
    usage: '移除竞对',
    aliases: ['移除竞对', '删竞对', '不要这个对手'],
    desc: '从当前店的竞争圈移除对手（需二次确认）',
    implemented: true,
  },
  {
    key: 'profile_rename',
    group: 'setting',
    label: '修改称呼',
    usage: '改名',
    aliases: ['改名', '改称呼', '修改称呼', '叫我'],
    desc: '修改机器人对您的称呼（不影响账号与数据）',
    implemented: true,
    hiddenInHelp: true, // 已在帮助文案与新手引导中提示，不占菜单行数
  },
  {
    key: 'help',
    group: 'setting',
    label: '帮助',
    usage: '帮助',
    aliases: ['帮助', '指令', '菜单', '怎么用', '你能干什么'],
    desc: '查看全部指令',
    implemented: true,
    // 帮助本身不列进帮助里(自我引用没意义),改由页脚提示
    hiddenInHelp: true,
  },
];

export function getIntent(key) {
  return INTENTS.find((it) => it.key === key) || null;
}

// 已实现的意图
export function listImplementedIntents() {
  return INTENTS.filter((it) => it.implemented);
}

// 需要在帮助里逐条列出的意图(剔除自引用项)
export function listHelpIntents() {
  return listImplementedIntents().filter((it) => !it.hiddenInHelp);
}

// 主指令:帮助里逐条带说明展开
// secondary 的指令不展开 —— 13 条全展开会超过 15 行,手机端需滚动没人看。
// 能力不做限制:折叠的指令照样能用,只是不占菜单位置。
export function listPrimaryIntents() {
  return listHelpIntents().filter((it) => it.primary);
}

// 次指令:仅在页脚汇总一行,让用户知道它们存在
export function listSecondaryIntents() {
  return listHelpIntents().filter((it) => !it.primary);
}

// 别名 → 意图 key 映射。只收已实现的意图,未实现的别名不参与解析。
export function buildAliasMap() {
  const map = new Map();
  for (const it of INTENTS) {
    if (!it.implemented) continue;
    for (const alias of it.aliases) map.set(alias, it.key);
  }
  return map;
}

const HELP_FOOTER = '💡 完整说明见 App「我的 → 智能机器人与群通知」';

// 群内帮助文案:主指令带说明展开 + 次指令页脚汇总。
// Markdown 版式:分组标题加粗、指令用原生无序列表(企微渲染最稳)。
// 行数必须可控(手机端免滚动):当前约 15 行
export function renderHelpText() {
  const lines = ['**🤖 HotelRadar 机器人**'];
  const groups = INTENT_GROUPS.filter((g) => listPrimaryIntents().some((it) => it.group === g.key));

  groups.forEach((group) => {
    lines.push('');
    lines.push(`${group.icon} **${group.title}**`);
    for (const it of listPrimaryIntents().filter((x) => x.group === group.key)) {
      lines.push(`- ${it.usage} — ${it.desc}`);
    }
  });

  const folded = listSecondaryIntents();
  if (folded.length) {
    lines.push('');
    lines.push(`💡 还有：${folded.map((it) => it.label).join(' · ')}`);
  }
  lines.push(HELP_FOOTER);
  return lines.join('\n');
}

// 听不懂 / 只 @ 了一下:同一份指令清单,前面加一句原因。
// Markdown 版式不再重复标题,原因句后接菜单。
// 企微没有「被拉进群」事件,群里第一次被 @ 是能可靠发出菜单的时机。
// 单聊帮助文案（2026-10-28 用户确认设计）：catalog 单一事实源，替换 commandRouter 硬编码。
// 与群菜单的差异：
//   ① 群专用指令（groupOnly）不出现，仅底部一行引导；
//   ② 可跳转意图带 🔗 标记（回执带免密深链，点开即看）；
//   ③ 「登录」独立成 🔑 网页版区（登录是正则指令不在 intent 体系，固定文案）；
//   ④ 序号选店是单聊专属交互（全部门店列表带序号），置于查询区首位。
// 显式 key 列表而非动态过滤：菜单行数可控、不受未来新增意图干扰。
const SINGLE_QUERY_KEYS = [
  'all_hotels', 'overview', 'price', 'future', 'stock',
  'competitor', 'alerts', 'advice', 'advice_review', 'myhotels',
];
const SINGLE_SETTING_KEYS = [
  'alert_setting', 'my_plan', 'scrape_now', 'hotel_add', 'hotel_remove',
  'competitor_add', 'competitor_remove', 'profile_rename',
];

export function renderSingleHelpText() {
  const byKey = new Map(INTENTS.map((it) => [it.key, it]));
  const line = (key) => {
    const it = byKey.get(key);
    if (!it || !it.implemented || it.groupOnly) return '';
    return `- ${it.usage} — ${it.desc}${it.linkHint ? ' 🔗' : ''}`;
  };

  const lines = ['**🤖 酒店助手 · 个人版**', ''];

  lines.push('📊 **查询**');
  lines.push('- 全部门店 — 一次看所有门店（带序号，回复序号或「序号+功能」查指定门店）');
  for (const k of SINGLE_QUERY_KEYS) {
    if (k === 'all_hotels') continue; // 已作为首行特殊展开
    const l = line(k);
    if (l) lines.push(l);
  }

  lines.push('', '⚙️ **设置**');
  for (const k of SINGLE_SETTING_KEYS) {
    const l = line(k);
    if (l) lines.push(l);
  }

  lines.push('', '🔑 **网页版**');
  lines.push('- 登录 — 免密进入网页版（24 小时内可重复点开）');

  lines.push(
    '',
    '🔗 带 🔗 的指令，回执会带网页版直达链接，点开即看完整图表，无需登录',
    '💡 绑定门店、切换门店等群指令，请在门店群内 @机器人 使用',
  );
  return lines.join('\n');
}

export function renderUnknownText(reason) {
  const menu = renderHelpText();
  if (!reason) return menu;
  return `${reason}\n${menu}`;
}

// 供 H5 说明书 / 管理后台指令目录消费的可序列化结构
export function serializeCatalog() {
  return {
    groups: INTENT_GROUPS.map((g) => ({ ...g })),
    intents: INTENTS.map((it) => ({
      key: it.key,
      group: it.group,
      label: it.label,
      usage: it.usage,
      aliases: [...it.aliases],
      desc: it.desc,
      implemented: it.implemented,
      primary: it.primary === true,
    })),
  };
}
