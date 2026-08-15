import mongoose from 'mongoose';

const creditLedgerSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  direction: { type: String, enum: ['in', 'out'], required: true },
  points: { type: Number, required: true, min: 1 },
  paidDelta: { type: Number, default: 0 },
  bonusDelta: { type: Number, default: 0 },
  bucket: { type: String, enum: ['paid', 'bonus', 'mixed'], default: 'mixed' },
  reasonType: { type: String, required: true },
  note: { type: String, default: '' },
  operatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  operatorRole: { type: String, default: '' },
  relatedType: { type: String, default: '' },
  relatedId: { type: String, default: '' },
  paidBalanceAfter: { type: Number, default: 0 },
  bonusBalanceAfter: { type: Number, default: 0 },
  meta: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });

creditLedgerSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('CreditLedger', creditLedgerSchema);
