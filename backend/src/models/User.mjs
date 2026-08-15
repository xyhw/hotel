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
