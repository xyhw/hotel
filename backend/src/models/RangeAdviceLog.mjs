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
// 90 天 TTL（2026-11-08 用户拍板）：建议运行流水只有管理后台读近期数据，
// 超期无读者；实测 856 条/天，不设 TTL 一年 31 万条。建议内容在 ScrapeRecord，不受影响。
rangeAdviceLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 });

export default mongoose.model('RangeAdviceLog', rangeAdviceLogSchema);
