// src/models/AibotIdentity.mjs
// 单聊身份映射:企微成员 userid ↔ 系统账号。
// 与 AibotBinding 的区别:Binding 是「人 × 店 × 群」(hotelId 必填),
// Identity 是「人 × 企微身份」(无酒店、无群),支撑单聊的「人视角」。
// 生命周期:用户 H5 生成口令 → pending → 私聊发送口令 → 校验写 wecomUserid → active
import mongoose from 'mongoose';

const identitySchema = new mongoose.Schema({
  // 归属系统账号(数据隔离铁律:所有单聊查询按此 userId 限定)
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // 哪台机器人(同一机器人下一个人只有一条 active 身份)
  botRef: { type: mongoose.Schema.Types.ObjectId, ref: 'AibotBot', required: true },
  // 企微成员 userid(单聊时由帧的 body.from.userid 提供)
  wecomUserid: { type: String, default: '', trim: true },
  // 展示用备注(企微昵称/用户自填),便于 H5 上区分多台机器人下的身份
  label: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'active'], default: 'pending', index: true },
  // 配对令牌:pending 态有效;哈希存储,15 分钟过期(复用 bindingCode 模式)
  // select:false 为秘密字段;配对查询必须显式 .select('+identityCodeHash +identityCodeExpireAt')
  identityCodeHash: { type: String, default: '', select: false },
  identityCodeExpireAt: { type: Date, default: null, select: false },
  boundAt: { type: Date, default: null },
  lastMsgAt: { type: Date, default: null },
}, { timestamps: true });

// 唯一索引只约束 active 身份:同一机器人下一个企微成员只配一个账号。
// pending 态 wecomUserid 为空串,不参与唯一(允许多个用户同时持有待配对口令)。
identitySchema.index(
  { botRef: 1, wecomUserid: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } },
);

identitySchema.methods.isActive = function () {
  return this.status === 'active';
};

export default mongoose.model('AibotIdentity', identitySchema);