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
    desc: '价格、库存、告警一段话总结',
    implemented: false,
  },
  {
    key: 'price',
    group: 'query',
    label: '价格',
    usage: '价格',
    aliases: ['价格', '房价', '今日价格', '最低价', '多少钱', '价格?'],
    desc: '今日各房型最低价',
    implemented: true,
  },
  {
    key: 'future',
    group: 'query',
    label: '未来',
    usage: '未来7天',
    aliases: ['未来', '未来7天', '未来价格', '明天', '趋势', '走势'],
    desc: '未来 7 天价格走势',
    implemented: false,
  },
  {
    key: 'stock',
    group: 'query',
    label: '库存',
    usage: '库存',
    aliases: ['库存', '房态', '剩余', '还有房吗', '售罄'],
    desc: '各房型库存与紧张情况',
    implemented: false,
  },
  {
    key: 'competitor',
    group: 'query',
    label: '竞对',
    usage: '竞对',
    aliases: ['竞对', '竞对价格', '竞争对手', '比价', '周边'],
    desc: '周边竞对最新比价',
    implemented: true,
  },
  {
    key: 'alerts',
    group: 'query',
    label: '告警',
    usage: '告警',
    aliases: ['告警', '预警', '报警', '最新告警'],
    desc: '最近 5 条预警',
    implemented: true,
  },
  {
    key: 'advice',
    group: 'query',
    label: 'AI建议',
    usage: '建议',
    aliases: ['建议', 'AI建议', '怎么调价', '要不要涨'],
    desc: 'AI 调价与运营建议',
    implemented: false,
  },
  {
    key: 'myhotels',
    group: 'query',
    label: '我的酒店',
    usage: '我的酒店',
    aliases: ['我的酒店', '酒店列表', '我的店', '我的门店'],
    desc: '我监控的全部酒店与最新价',
    implemented: true,
  },

  // ---- 设置类 ----
  {
    key: 'bind',
    group: 'setting',
    label: '绑定',
    usage: '绑定 <口令>',
    aliases: ['绑定', '关联'],
    desc: '把本群接入某门店',
    implemented: true,
  },
  {
    key: 'unbind',
    group: 'setting',
    label: '解绑',
    usage: '解绑',
    aliases: ['解绑', '解除绑定'],
    desc: '解除本群与门店的绑定',
    implemented: true,
  },
  {
    key: 'chat_hotels',
    group: 'setting',
    label: '本群酒店',
    usage: '本群酒店',
    aliases: ['本群酒店', '本群门店', '群内酒店', '群内门店'],
    desc: '查看本群已绑定的门店',
    implemented: false,
  },
  {
    key: 'switch',
    group: 'setting',
    label: '切换门店',
    usage: '切换 <序号>',
    aliases: ['切换', '切换门店', '换成', '选门店', '看门店'],
    desc: '把某门店设为本群当前查询对象',
    implemented: false,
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

// 别名 → 意图 key 映射。只收已实现的意图,未实现的别名不参与解析。
export function buildAliasMap() {
  const map = new Map();
  for (const it of INTENTS) {
    if (!it.implemented) continue;
    for (const alias of it.aliases) map.set(alias, it.key);
  }
  return map;
}

const HELP_TITLE = '🤖 HotelRadar 机器人';
const HELP_FOOTER = '💡 回复「指令」随时查看本菜单';

// 群内帮助文案:按分组渲染 + 等宽缩进,只用纯文本手段保证企微渲染稳定
export function renderHelpText() {
  const lines = [HELP_TITLE, '─'.repeat(20)];
  const groups = INTENT_GROUPS.filter((g) => listHelpIntents().some((it) => it.group === g.key));

  groups.forEach((group, gi) => {
    if (gi > 0) lines.push('');
    lines.push(`${group.icon} ${group.title}${group.hint ? `（${group.hint}）` : ''}`);
    for (const it of listHelpIntents().filter((x) => x.group === group.key)) {
      lines.push(`  • ${it.usage} — ${it.desc}`);
    }
  });

  lines.push('');
  lines.push(HELP_FOOTER);
  return lines.join('\n');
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
    })),
  };
}
