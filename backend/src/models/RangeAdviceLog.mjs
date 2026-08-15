import mongoose from 'mongoose';

const rangeAdviceLogSchema = new mongoose.Schema({
  hotelId: { type: String, required: true, index: true },
  hotelName: { type: String, default: '' },
  scope: { type: String, required: true, index: true },
  cacheKey: { type: String, default: '', index: true },
  promptVersion: { type: String, default: 'v1' },
  cacheHit: { type: Boolean, default: false },
  usedLlm: { type: Boolean, default: false },
  status: { type: String, enum: ['success', 'fallback', 'error', 'cache_hit'], default: 'success', index: true },
  durationMs: { type: Number, default: 0 },
  reason: { type: String, default: '' },
  model: { type: String, default: '' },
}, { timestamps: true });

rangeAdviceLogSchema.index({ createdAt: -1 });
rangeAdviceLogSchema.index({ hotelId: 1, scope: 1, createdAt: -1 });

export default mongoose.model('RangeAdviceLog', rangeAdviceLogSchema);
