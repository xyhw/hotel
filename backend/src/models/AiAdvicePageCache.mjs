import mongoose from 'mongoose';

const aiAdvicePageCacheSchema = new mongoose.Schema({
  cacheKey: { type: String, required: true, unique: true },
  scope: { type: String, enum: ['overview', 'detail'], required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  hotelId: { type: String, default: '', index: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

aiAdvicePageCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
aiAdvicePageCacheSchema.index({ userId: 1, scope: 1, hotelId: 1, updatedAt: -1 });

export default mongoose.model('AiAdvicePageCache', aiAdvicePageCacheSchema);
