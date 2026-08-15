import mongoose from 'mongoose';

const rangeAdviceCacheSchema = new mongoose.Schema({
  hotelId: { type: String, required: true, index: true },
  scope: { type: String, required: true, index: true },
  cacheKey: { type: String, required: true, unique: true },
  promptVersion: { type: String, default: 'v1' },
  advice: { type: mongoose.Schema.Types.Mixed, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

rangeAdviceCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
rangeAdviceCacheSchema.index({ hotelId: 1, scope: 1, updatedAt: -1 });

export default mongoose.model('RangeAdviceCache', rangeAdviceCacheSchema);
