// src/models/ScrapeRecord.mjs
import mongoose from 'mongoose';

const roomSchema = new mongoose.Schema({
  name:     String,
  area:     String,
  minPrice: Number,
  stock:    Number,
  status:   { type: String, enum: ['充足', '偏少', '紧张', '售罄'], default: '充足' },
}, { _id: false });

const futureDaySchema = new mongoose.Schema({
  date: { type: String, required: true },
  minPrice: { type: Number, default: 0 },
  avgPrice: { type: Number, default: 0 },
  maxPrice: { type: Number, default: 0 },
  totalAvailableRooms: { type: Number, default: null },
  soldOutRate: { type: Number, default: null },
  rooms: [{
    name: String,
    minPrice: Number,
    stock: Number,
    status: { type: String, enum: ['充足', '偏少', '紧张', '售罄'], default: '充足' },
  }],
}, { _id: false });

const scrapeRecordSchema = new mongoose.Schema({
  userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  hotelId:     { type: String, required: true, index: true },
  providerId:  { type: String, required: true, index: true },
  providerHotelId: { type: String, required: true },
  hotelName:   { type: String, default: '' },
  // 酒店基础信息：采集到后可长期复用，不要求每次都重新抓取
  hotelMeta: {
    roomCount: { type: Number, default: null },
    renovationTime: { type: String, default: '' },
  },
  date:        { type: String, required: true },  // YYYY-MM-DD
  checkIn:     { type: String },
  checkOut:    { type: String },
  minPrice:    { type: Number, default: 0 },
  avgPrice:    { type: Number, default: 0 },
  maxPrice:    { type: Number, default: 0 },
  soldOutRate: { type: Number, default: 0 },
  rooms:       [roomSchema],
  // 未来7天远期价格（每天首次自动采集或手动采集更新）
  futurePrices: [futureDaySchema],
  nearby:      [{
    hotelId: String,
    providerId: String,
    providerHotelId: String,
    cityCode: String,
    name: String,
    minPrice: Number,
    distance: Number,
  }],
  // 时间点 AI 建议：抓一次生成一次，持久化保存，用于事后复盘
  pointAdvice: {
    summary: { type: String, default: '' },
    trend: { type: String, default: '' },
    inventory: { type: String, default: '' },
    action: { type: String, default: '' },
    sampleCount: { type: Number, default: null },
    basis: { type: mongoose.Schema.Types.Mixed, default: null },
    actionData: { type: mongoose.Schema.Types.Mixed, default: null },
    llmMeta: { type: mongoose.Schema.Types.Mixed, default: null },
    generatedAt: { type: Date, default: null },
  },
  raw:         { type: mongoose.Schema.Types.Mixed },  // 原始数据备份
  scrapedAt:   { type: Date, default: Date.now },
}, { timestamps: true });

scrapeRecordSchema.index({ userId: 1, providerId: 1, providerHotelId: 1, date: 1 });
scrapeRecordSchema.index({ userId: 1, hotelId: 1, date: 1 });
scrapeRecordSchema.index({ date: -1, scrapedAt: -1 });
scrapeRecordSchema.index({ scrapedAt: 1 }, { expireAfterSeconds: 365 * 24 * 3600 }); // TTL

export default mongoose.model('ScrapeRecord', scrapeRecordSchema);
