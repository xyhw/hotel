import mongoose from 'mongoose';

const creditOrderSchema = new mongoose.Schema({
  orderNo: { type: String, required: true, unique: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  productType: { type: String, enum: ['plan'], default: 'plan' },
  productCode: { type: String, required: true },
  months: { type: Number, default: 1 },
  pointsCost: { type: Number, required: true, min: 1 },
  paidUsed: { type: Number, default: 0 },
  bonusUsed: { type: Number, default: 0 },
  status: { type: String, enum: ['pending', 'paid', 'refunded', 'cancelled'], default: 'pending', index: true },
  activatedAt: { type: Date, default: null },
  activatedUntil: { type: Date, default: null },
  refundedAt: { type: Date, default: null },
  manualRefundRequired: { type: Boolean, default: true },
  createdBy: { type: String, enum: ['user', 'admin', 'system'], default: 'user' },
  operatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  note: { type: String, default: '' },
}, { timestamps: true });

creditOrderSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('CreditOrder', creditOrderSchema);
