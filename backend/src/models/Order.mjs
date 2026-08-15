// src/models/Order.mjs
import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({
  userId:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  orderId:    { type: String, required: true, unique: true },  // 内部订单号
  wxOrderId:  { type: String, default: '' },  // 微信支付订单号
  plan:       { type: String, enum: ['pro', 'enterprise', 'api'], required: true },
  months:     { type: Number, default: 1 },
  amount:     { type: Number, required: true },  // 分（人民币）
  status:     { type: String, enum: ['pending', 'paid', 'failed', 'refunded'], default: 'pending' },
  paidAt:     { type: Date, default: null },
  expiry:     { type: Date, default: null },
}, { timestamps: true });

export default mongoose.model('Order', orderSchema);
