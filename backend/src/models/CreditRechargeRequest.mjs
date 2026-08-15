import mongoose from 'mongoose';

const creditRechargeRequestSchema = new mongoose.Schema({
  requestNo: { type: String, required: true, unique: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  points: { type: Number, required: true, min: 1 },
  channel: { type: String, enum: ['manual', 'wechat', 'alipay'], default: 'manual' },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
  note: { type: String, default: '' },
  adminNote: { type: String, default: '' },
  operatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  operatorRole: { type: String, default: '' },
  processedAt: { type: Date, default: null },
  creditedAt: { type: Date, default: null },
  meta: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });

creditRechargeRequestSchema.index({ userId: 1, createdAt: -1 });
creditRechargeRequestSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model('CreditRechargeRequest', creditRechargeRequestSchema);
