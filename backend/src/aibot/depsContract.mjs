// src/aibot/depsContract.mjs
// 机器人渠道依赖契约：commandRouter 调用的业务函数必须齐全，否则会「静默降级」。
//
// 为什么要这个护栏（2026-10-17 真实事故）：
//   飞书渠道接入时只注入了身份适配器、漏了 18 个业务依赖，commandRouter 里
//   `typeof deps.listUserHotels === 'function' ? ... : []` 静默兜底成空数组，
//   已配对用户发指令被回「你还没有监控中的门店」——看起来像业务 bug，实际是接线缺失。
//   静默降级是万恶之源：宁可建连失败并点名缺失项，也不要「能连但不会干活」。

/**
 * 平台无关的业务依赖清单（内容生产层）。
 * 与 daemon.buildDbDepsFromModels 的返回键保持一致——新增指令若需要新依赖，须同步这里。
 */
export const REQUIRED_BUSINESS_DEPS = [
  // 门店查询与管理
  'listUserHotels',
  'listAllHotelsOverview',
  'searchHotelRows',
  'addMonitorHotel',
  'removeMonitorHotel',
  'getMonitorCompetitors',
  'getCompetitorCandidates',
  'updateCompetitors',
  // 附近门店（飞书位置消息 + 店名锚点）
  'searchNearbyHotels',
  'resolveNearbyAnchor',
  // 单店数据
  'getTodayPrice',
  'getOverview',
  'getFuturePrices',
  'getAdvice',
  'getAdviceScorecard',
  'getCompetitorCompare',
  'getRecentAlerts',
  // 套餐与采集
  'getMyPlan',
  'triggerScrapeNow',
  // 告警推送偏好
  'getAlertPushMode',
  'setAlertPushMode',
  'setUserNotifyMode',
  // 零门槛注册建号与身份维护
  'registerUserByBot',
  // 飞书手机号自动匹配（openId → 飞书 contact API 手机号；外部用户降级 ok:false）
  'getFeishuUserProfile',
  // 飞书免密登录：一次性 magic token + H5 链接
  'createMagicLoginToken',
  'updateUserNickname',
  'getCtripSessionStatus',
  // 身份维护（平台无关部分：只按 _id 更新 lastMsgAt）
  'touchIdentity',
];

/**
 * 渠道身份适配清单（平台相关，由各渠道自己提供）。
 * 企微 daemon 自带（wecomUserid 维度）；飞书由 buildFeishuDeps 适配（openId 维度）。
 */
export const REQUIRED_IDENTITY_DEPS = [
  'findIdentity',
  'findPendingIdentityByCode',
  'activateIdentity',
];

/**
 * 校验依赖契约，缺失即抛错并点名。
 * @param {object} deps 依赖对象
 * @param {object} [opts]
 * @param {string} [opts.label] 渠道/阶段标识，用于错误信息定位
 * @param {boolean} [opts.requireIdentity] 是否同时要求身份适配键（渠道自身实现时才要求）
 * @returns {object} 原样返回 deps（便于链式使用）
 */
export function assertDepsContract(deps, { label = 'deps', requireIdentity = false } = {}) {
  const required = requireIdentity
    ? [...REQUIRED_BUSINESS_DEPS, ...REQUIRED_IDENTITY_DEPS]
    : REQUIRED_BUSINESS_DEPS;
  const missing = required.filter((key) => typeof deps?.[key] !== 'function');
  if (missing.length) {
    throw new Error(
      `[${label}] 机器人依赖契约不完整，缺少 ${missing.length} 个函数：${missing.join(', ')}。`
      + '缺依赖会导致指令静默降级（如「你还没有监控中的门店」），请补齐注入再启动。',
    );
  }
  return deps;
}
