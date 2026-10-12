// src/models/OperationLog.mjs - 操作日志
import mongoose from 'mongoose';

const operationLogSchema = new mongoose.Schema({
  userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  openid:    { type: String },
  action:    { type: String, required: true },
  target:    { type: String, default: '' },
  detail:    { type: mongoose.Schema.Types.Mixed, default: {} },
  ip:        { type: String, default: '' },
  result:    { type: String, enum: ['success', 'fail'], default: 'success' },
  message:   { type: String, default: '' },
}, { timestamps: true });

operationLogSchema.index({ createdAt: -1 });
operationLogSchema.index({ action: 1, createdAt: -1 });
// B2.3 月度 AI 配额计数查询路径（userId + action + 月窗口 countDocuments）
operationLogSchema.index({ userId: 1, action: 1, createdAt: -1 });

export default mongoose.model('OperationLog', operationLogSchema);
