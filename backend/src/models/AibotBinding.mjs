// src/models/AibotBinding.mjs
// 智能机器人绑定:一酒店一机器人(chatid 会话)。
// 生命周期:管理员在 H5/Admin 创建(填 BotID+Secret,生成口令) → pending
//          → 群里 @机器人「绑定 HR-XXXX」 → 校验口令写 chatid → active
//          → secret 变更/机器人被删 → invalid(可重新绑定)
import mongoose from 'mongoose';

const bindingSchema = new mongoose.Schema({
  // 归属:哪个监控账号创建的绑定(权限与扣费归属)
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // 绑定的主监控酒店(一店一绑定)
  hotelId: { type: String, required: true, index: true },
  hotelName: { type: String, default: '' },

  // 该酒店组织的智能机器人凭证(BotID+Secret,secret 等同密码)
  botId: { type: String, required: true, trim: true },
  botSecret: { type: String, required: true, select: false, default: '' },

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

// 一店一机器人;同店换机器人需先失效旧绑定
bindingSchema.index({ hotelId: 1, botId: 1 }, { unique: true });
bindingSchema.index({ status: 1, chatid: 1 });

// 视图辅助:是否可接收推送(激活且 chatid 就位)
bindingSchema.methods.isPushable = function () {
  return this.status === 'active' && Boolean(this.chatid);
};

export default mongoose.model('AibotBinding', bindingSchema);
