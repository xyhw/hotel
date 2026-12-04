// 管理后台菜单/能力清单（单一数据源）
//
// 两端菜单都从这里生成：
//   · PC 管理后台(5175)  → getAdminSurfaceEntries('web')
//   · H5 管理后台(5173)  → getAdminSurfaceEntries('h5')
//
// 【产品定位（2026-11-01 用户拍板）】
// H5 管理后台定位是「简单的管理配置」，只覆盖高频、手机上真正用得上的能力；
// 重型运维配置（邮件中心/公众号/携程登录/机器人分组/采集与调度）保持 PC 专属，
// 不是遗漏，而是有意为之 —— 不要再把它们当作「双端不同步」来补。
//
// 【唯一要求双端完全对等的配置项：ai-settings（AI 配置）】
// 主模型、备选模型、流式、引擎链等是产品核心，PC 与 H5 必须字段一致，
// 由 test/adminDualSurfaceSync.test.mjs 钉住，防退化。
export const adminCapabilityCatalog = [
  {
    key: 'dashboard',
    title: '数据概览',
    description: '查看运营指标、集团拆分和 AI 建议总览。',
    surfaces: {
      web: { enabled: true, id: 'dashboard', path: '/dashboard', name: 'Dashboard', icon: 'DataLine' },
      h5: { enabled: false },
    },
  },
  {
    key: 'users',
    title: '用户管理',
    description: '管理角色、套餐、状态与用户详情。',
    surfaces: {
      web: { enabled: true, id: 'users', path: '/users', name: 'Users', icon: 'User' },
      h5: { enabled: true, id: 'users', path: '/admin/users', name: 'AdminUsers' },
    },
  },
  {
    key: 'groups',
    title: '用户组权限',
    description: '维护固定角色组的权限集合。',
    surfaces: {
      web: { enabled: false },
      h5: { enabled: true, id: 'groups', path: '/admin/groups', name: 'AdminGroups' },
    },
  },
  {
    key: 'monitors',
    title: '酒店监控',
    description: '从管理员视角看全局监控酒店与订阅用户。',
    surfaces: {
      web: { enabled: true, id: 'hotels', path: '/hotels', name: 'Hotels', icon: 'OfficeBuilding' },
      h5: { enabled: true, id: 'monitors', path: '/admin/monitors', name: 'AdminMonitors' },
    },
  },
  {
    key: 'plans',
    title: '套餐权益',
    description: '管理套餐定义和权益阈值。',
    surfaces: {
      web: { enabled: true, id: 'plans', path: '/plans', name: 'Plans', icon: 'Setting' },
      h5: { enabled: true, id: 'plans', path: '/admin/plans', name: 'AdminPlans' },
    },
  },
  {
    key: 'credits',
    title: '积分充值',
    description: '审核充值申请并确认积分到账。',
    surfaces: {
      web: { enabled: true, id: 'credits', path: '/credits', name: 'Credits', icon: 'Coin' },
      h5: { enabled: true, id: 'credits', path: '/admin/credits', name: 'AdminCredits' },
    },
  },
  {
    key: 'scrape',
    title: '采集中心',
    description: '查看采集统计、失败任务和调度状态。',
    surfaces: {
      web: { enabled: true, id: 'scrape', path: '/scrape', name: 'Scrape', icon: 'TrendCharts' },
      h5: { enabled: true, id: 'scrape', path: '/admin/scrape', name: 'AdminScrape' },
    },
  },
  {
    // PC 专属：调度/频率等重型配置，H5 不提供（见文件头定位说明）
    key: 'scrape-settings',
    title: '采集与调度',
    description: '维护调度策略、未来 7 天采集和后台参数。',
    surfaces: {
      web: { enabled: true, id: 'scrape-settings', path: '/scrape-settings', name: 'ScrapeSettings', icon: 'Setting' },
      h5: { enabled: false },
    },
  },
  {
    key: 'alerts',
    title: '预警管理',
    description: '查看预警事件、规则配置和处理记录。',
    surfaces: {
      web: { enabled: true, id: 'alerts', path: '/alerts', name: 'Alerts', icon: 'Bell' },
      h5: { enabled: false },
    },
  },
  {
    key: 'orders',
    title: '积分订单',
    description: '查看积分订单总览。',
    surfaces: {
      web: { enabled: true, id: 'orders', path: '/orders', name: 'Orders', icon: 'ShoppingCart' },
      h5: { enabled: true, id: 'orders', path: '/admin/orders', name: 'AdminOrders' },
    },
  },
  {
    key: 'logs',
    title: '日志中心',
    description: '查看服务日志与操作日志。',
    surfaces: {
      web: { enabled: true, id: 'logs', path: '/logs', name: 'Logs', icon: 'Document' },
      h5: { enabled: true, id: 'logs', path: '/admin/logs', name: 'AdminLogs' },
    },
  },
  {
    key: 'ai-settings',
    title: 'AI 配置',
    description: '维护 AI 建议模型、规则和可观测配置。',
    surfaces: {
      web: { enabled: true, id: 'ai-settings', path: '/ai-settings', name: 'AiSettings', icon: 'Document' },
      // 2026-11-01：H5 管理后台同步开放 AI 配置入口（与 PC 端功能对等）
      h5: { enabled: true, id: 'ai-settings', path: '/admin/ai-settings', name: 'AdminAiSettings' },
    },
  },
  {
    // PC 专属：运维配置，H5 不提供
    key: 'mail-settings',
    title: '邮件中心',
    description: '维护邮件发送配置与测试投递。',
    surfaces: {
      web: { enabled: true, id: 'mail-settings', path: '/mail-settings', name: 'MailSettings', icon: 'Document' },
      h5: { enabled: false },
    },
  },
  {
    // PC 专属：公众号一次性配置，H5 不提供
    key: 'wechat-settings',
    title: '公众号配置',
    description: '管理微信公众号对接配置、模板消息和服务器设置。',
    surfaces: {
      web: { enabled: true, id: 'wechat-settings', path: '/wechat-settings', name: 'WechatSettings', icon: 'ChatRound' },
      h5: { enabled: false },
    },
  },
  {
    // PC 专属：需扫码登录交互，H5 不提供
    key: 'ctrip-login',
    title: '携程登录',
    description: '绑定携程登录态（企微扫码）以解锁价格采集。',
    surfaces: {
      web: { enabled: true, id: 'ctrip-login', path: '/ctrip-login', name: 'CtripLogin', icon: 'Key' },
      h5: { enabled: false },
    },
  },
  {
    // PC 专属：机器人分组配置，H5 不提供
    key: 'robotGroups',
    title: '机器人分组',
    description: '按企微组织划分用户组,每组分配对应机器人;与套餐、角色权限互不影响。',
    surfaces: {
      web: { enabled: true, id: 'robot-groups', path: '/robot-groups', name: 'RobotGroups', icon: 'User' },
      h5: { enabled: false },
    },
  },
  {
    key: 'robots',
    title: '机器人管理',
    description: '统一管理企微智能机器人与飞书自建应用（对外共享机器人）凭证；配置后自动建长连接，用户配对即可私聊查数据、收告警。',
    surfaces: {
      web: { enabled: true, id: 'feishu-apps', path: '/feishu-apps', name: 'FeishuApps', icon: 'ChatDotRound' },
      h5: { enabled: true, id: 'robots', path: '/admin/robots', name: 'AdminRobots' },
    },
  },
  {
    key: 'settings',
    title: '系统设置',
    description: '维护基础配置、未来 7 天采集和系统摘要。',
    surfaces: {
      web: { enabled: true, id: 'settings', path: '/settings', name: 'Settings', icon: 'Setting' },
      h5: { enabled: true, id: 'settings', path: '/admin/settings', name: 'AdminSettings' },
    },
  },
]

export function getAdminSurfaceEntries(surface) {
  return adminCapabilityCatalog.flatMap((capability) => {
    const entry = capability?.surfaces?.[surface]
    if (!entry?.enabled) return []
    return [{
      capabilityKey: capability.key,
      id: entry.id,
      path: entry.path,
      name: entry.name,
      icon: entry.icon || '',
      title: capability.title,
      description: capability.description || '',
    }]
  })
}

export function getAdminSurfaceIds(surface) {
  return getAdminSurfaceEntries(surface).map((entry) => entry.id)
}
