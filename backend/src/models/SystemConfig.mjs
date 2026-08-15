// src/models/SystemConfig.mjs - 系统配置持久化
import mongoose from 'mongoose';

const systemConfigSchema = new mongoose.Schema({
  key:   { type: String, required: true, unique: true },
  value: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true });

export default mongoose.model('SystemConfig', systemConfigSchema);
