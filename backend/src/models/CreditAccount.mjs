import mongoose from 'mongoose';

const creditAccountSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
  paidBalance: { type: Number, default: 0 },
  bonusBalance: { type: Number, default: 0 },
  totalPaidGranted: { type: Number, default: 0 },
  totalBonusGranted: { type: Number, default: 0 },
  totalPaidConsumed: { type: Number, default: 0 },
  totalBonusConsumed: { type: Number, default: 0 },
}, { timestamps: true });

export default mongoose.model('CreditAccount', creditAccountSchema);
