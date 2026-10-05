// src/models/AlertRule.mjs
import mongoose from 'mongoose';

const alertRuleSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  isSystem: { type: Boolean, default: false },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  enabled: { type: Boolean, default: true, index: true },
  scope: { type: String, enum: ['global', 'hotel'], default: 'global' },
  hotelId: { type: String, default: '' },
  metric: {
    type: String,
    enum: [
      'min_price',
      'price_change_pct',
      'sold_out_rate',
      'min_stock',
      'low_stock_count',
      'consecutive_soldout_3d',
      'weekend_surge_pct',
      'competitor_price_below_mine',
      'competitor_soldout_chance',
      'competitor_price_increase',
      'competitor_price_decrease',
      'competitor_stock_release'
    ],
    required: true,
  },
  operator: { type: String, enum: ['gt', 'gte', 'lt', 'lte', 'eq', 'between'], default: 'gte' },
  threshold: { type: Number, default: 0 },
  thresholdMax: { type: Number, default: null },
  severity: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
  cooldownMinutes: { type: Number, default: 60 },
  notifyMode: { type: String, enum: ['immediate', 'silent'], default: 'immediate' },
  actionSuggestion: { type: String, default: '' },
}, { timestamps: true });

alertRuleSchema.index({ userId: 1, enabled: 1, scope: 1, metric: 1 });

export default mongoose.model('AlertRule', alertRuleSchema);
