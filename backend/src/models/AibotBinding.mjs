// src/models/AibotBinding.mjs
// 群绑定:一酒店一通知群(chatid)。机器人凭证在 AibotBot(集团级),
// 本表只负责「群 ↔ 酒店」映射与推送路由。
// 生命周期:用户创建(生成口令) → pending
//          → 群里 @机器人「绑定 HR-XXXX」 → 校验口令写 chatid → active
//          → 机器人被删/secret 失效 → invalid(可重新绑定)
import mongoose from 'mongoose';

const bindingSchema = new mongoose.Schema({
  // 归属:哪个监控账号创建的绑定(权限与扣费归属)
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // 绑定的主监控酒店(一店一绑定)
  hotelId: { type: String, required: true, index: true },
  hotelName: { type: String, default: '' },

  // 使用哪台集团机器人推送(引用 AibotBot)
  botRef: { type: mongoose.Schema.Types.ObjectId, ref: 'AibotBot', default: null, index: true },

  // 群会话:激活后由「绑定口令」流程写入
  chatid: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'active', 'invalid'], default: 'pending', index: true },

  // 同群 webhook 消息推送腿(可选):@ 提醒走这条腿(复用 wecomBotService)
  webhookKey: { type: String, default: '', select: false },

  // 绑定口令:pending 态有效;哈希存储,15 分钟过期
  bindingCodeHash: { type: String, default: '' },
  bindingCodeExpireAt: { type: Date, default: null },
  activatedAt: { type: Date, default: null },
  lastMsgAt: { type: Date, default: null },

  // 最近一次推送失败原因(连接断开/口令失效等,运营排障用)
  lastError: { type: String, default: '' },
}, { timestamps: true });

// 一店一群:同店只允许一条绑定(换群走重新生成口令/解绑重绑)
bindingSchema.index({ userId: 1, hotelId: 1 }, { unique: true });
// 一群只对应一店:仅对 active 生效(pending 未拿到 chatid,不参与约束)
bindingSchema.index(
  { chatid: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } },
);

// 视图辅助:是否可接收推送(激活且 chatid 就位)
bindingSchema.methods.isPushable = function () {
  return this.status === 'active' && Boolean(this.chatid);
};

export default mongoose.model('AibotBinding', bindingSchema);
