// src/models/Hotel.mjs
import mongoose from 'mongoose';

const hotelSchema = new mongoose.Schema({
  hotelId:   { type: String, required: true, unique: true, index: true },
  name:      { type: String, required: true },
  brand:     { type: String, default: '' },
  city:      { type: String, default: '' },
  address:   { type: String, default: '' },
  lat:       { type: Number, default: null },
  lng:       { type: Number, default: null },
  rating:    { type: Number, default: 0 },
  tags:      [String],
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

hotelSchema.index({ city: 1 });
hotelSchema.index({ lat: 1, lng: 1 });

export default mongoose.model('Hotel', hotelSchema);
