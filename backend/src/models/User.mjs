// src/models/User.mjs
import mongoose from 'mongoose';

const AUTH_PROVIDER_OPTIONS = ['password', 'wechat'];

const userSchema = new mongoose.Schema({
  // 历史微信登录字段：迁移期间保留，允许为空
  openid: { type: String, index: true, sparse: true, default: undefined },
  // 新版账号体系字段
  wechatOpenId: { type: String, index: true, sparse: true, default: undefined },
  wechatUnionId: { type: String, index: true, sparse: true, default: undefined },

  // 账号密码登录字段
  username: { type: String, unique: true, index: true, sparse: true, trim: true, default: undefined },
  email: { type: String, unique: true, index: true, sparse: true, trim: true, lowercase: true, default: undefined },
  emailVerified: { type: Boolean, default: false },
  emailVerifiedAt: { type: Date, default: null },
  emailVerifyTokenHash: { type: String, default: undefined },
  emailVerifyExpireAt: { type: Date, default: null },
  passwordHash: { type: String, default: undefined },
  passwordResetTokenHash: { type: String, default: undefined },
  passwordResetExpireAt: { type: Date, default: null },

  authProviders: {
    type: [String],
    enum: AUTH_PROVIDER_OPTIONS,
    default: [],
  },

  // ---- 告警推送通道配置 ----
  // 企微群机器人 webhook key(完整 URL ?key= 后的 uuid 部分,入库前已归一化)。
  // key 等同密码:泄漏即可向该群发消息。本地单机部署阶段入库不加密,
  // API 输出一律脱敏(maskWecomBotKey);生产公网部署时需补加密存储(见 RUNBOOK 待办)。
  wecomBotKey: { type: String, default: '' },
  wecomBotKeyUpdatedAt: { type: Date, default: null },
  // 首选告警通道:null=默认企微群通知(有群就推), 'aibot'=按店群通知,
  // 'wecom_bot'=用户级群机器人, 'app'=显式关闭群推送(只留应用内)。
  pushChannel: { type: String, enum: ['wecom_bot', 'aibot', 'app', null], default: null },
  // wecom_bot 启用时可选:被 @ 的企微成员手机号,逗号分隔,最多 3 个
  wecomMentionMobile: { type: String, default: '' },
  // 采集播报频率:'every'=每次采集后播报(默认), 'daily'=仅每天生成 AI 日报,
  // 'alerts_only'=不播报常规采集,只保留告警通知
  scrapeNotifyMode: { type: String, enum: ['every', 'daily', 'alerts_only'], default: 'every' },
  // 告警通知模式：group 仅群（默认），both 群 + 私聊双通知。无群时单聊兜底不受此设置影响。
  alertPushMode: { type: String, enum: ['group', 'both'], default: 'group' },

  nickname: { type: String, default: '' },
  avatarUrl: { type: String, default: '' },
  role: { type: String, enum: ['super_admin', 'admin', 'user'], default: 'user' },
  plan: { type: String, enum: ['free', 'pro', 'enterprise', 'api'], default: 'free' },
  planExpiry: { type: Date, default: null },
  isActive: { type: Boolean, default: true },
  lastLoginAt: { type: Date, default: null },
}, { timestamps: true });

userSchema.methods.isPlanActive = function () {
  if (this.plan === 'free') return true;
  return this.planExpiry && this.planExpiry > new Date();
};

userSchema.methods.hotelLimit = function () {
  const limits = { free: 1, pro: 5, enterprise: Infinity, api: Infinity };
  return limits[this.plan] ?? 1;
};

export default mongoose.model('User', userSchema);
