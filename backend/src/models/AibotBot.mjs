// src/models/AibotBot.mjs
// 智能机器人凭证(集团级):一个账号(集团)配一台机器人,覆盖旗下全部分店群。
// 机器人只在企微企业内部群可用;跨集团(不同企微企业)必须各自建机器人,
// 因此模型按「一账号可多台」设计,UI 首期只暴露一台。
import mongoose from 'mongoose';

const botSchema = new mongoose.Schema({
  // 归属:哪个账号申请/登记了这台机器人
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  botId: { type: String, required: true, trim: true },
  botSecret: { type: String, required: true, select: false, default: '' },
  // 备注名(默认用 botId 尾号),多台机器人时便于区分
  label: { type: String, default: '' },
  // 机器人分享链接(企微详情页获取,固定不变且不过期):用于前端渲染加机器人二维码
  shareLink: { type: String, default: '' },
  status: { type: String, enum: ['active', 'invalid'], default: 'active', index: true },
  // 运维排障:最近一次连接成功时间与失败原因
  lastConnectedAt: { type: Date, default: null },
  lastError: { type: String, default: '' },
}, { timestamps: true });

// 同账号下同一台机器人只登记一次;账号内允许多台(跨企微企业场景)
botSchema.index({ userId: 1, botId: 1 }, { unique: true });

botSchema.methods.isUsable = function () {
  return this.status === 'active';
};

export default mongoose.model('AibotBot', botSchema);
