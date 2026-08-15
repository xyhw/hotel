export const RECHARGE_POINT_OPTIONS = [100, 200, 500, 1000, 2000, 5000];

const CHANNEL_DEFINITIONS = {
  manual: {
    code: 'manual',
    name: '人工确认',
    status: 'active',
    statusText: '当前可用',
    description: '提交申请后，由管理员核对线下到账并手动入账。',
    currentFlow: '不会自动扣款。请按约定方式完成转账，再填写备注方便管理员核账。',
    futureHint: '适合当前阶段所有充值需求，也是默认的稳定流程。',
    submitLabel: '提交充值申请',
    notePlaceholder: '可填写线下转账备注、付款人姓名、联系方式等',
    requestEnabled: true,
    onlineEnabled: false,
  },
  wechat: {
    code: 'wechat',
    name: '微信充值',
    status: 'reserved',
    statusText: '预留接入位',
    description: '正式微信支付尚未接入；现在提交的仍是人工确认申请。',
    currentFlow: '可先提交金额与备注，管理员会按线下收款记录核对后手动入账。',
    futureHint: '当前不会要求绑定微信；后续如接入真实支付，会沿用现有充值申请入口。',
    submitLabel: '提交申请（人工确认）',
    notePlaceholder: '可填写微信转账备注、付款昵称、订单截图说明等',
    requestEnabled: true,
    onlineEnabled: false,
  },
  alipay: {
    code: 'alipay',
    name: '支付宝充值',
    status: 'reserved',
    statusText: '预留接入位',
    description: '正式支付宝支付尚未接入；现在提交的仍是人工确认申请。',
    currentFlow: '可先提交金额与备注，管理员会按线下收款记录核对后手动入账。',
    futureHint: '后续如接入真实支付，这个通道会直接复用当前的积分充值口径。',
    submitLabel: '提交申请（人工确认）',
    notePlaceholder: '可填写支付宝转账单号、付款账号说明等',
    requestEnabled: true,
    onlineEnabled: false,
  },
};

function decorateChannel(definition = {}) {
  return { ...definition };
}

export function listRechargeChannels(user = {}) {
  return Object.values(CHANNEL_DEFINITIONS).map((item) => decorateChannel(item, user));
}

export function getRechargeChannelDefinition(code, user = {}) {
  const key = String(code || '').trim().toLowerCase();
  if (!key || !CHANNEL_DEFINITIONS[key]) return null;
  return decorateChannel(CHANNEL_DEFINITIONS[key], user);
}
