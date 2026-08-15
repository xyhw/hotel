#!/usr/bin/env node
// 为历史 ScrapeRecord 补齐 providerId 和 providerHotelId 字段

import '../src/lib/env.mjs';
import mongoose from 'mongoose';
import { normalizeProviderContext } from '../src/services/providerCatalog.mjs';
import ScrapeRecord from '../src/models/ScrapeRecord.mjs';

const BATCH_SIZE = 500;

async function migrate() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('✅ 已连接 MongoDB');

  const total = await ScrapeRecord.countDocuments({ providerId: { $exists: false } });
  console.log(`📊 待迁移记录数: ${total}`);

  if (total === 0) {
    console.log('✅ 无需迁移');
    process.exit(0);
  }

  let migrated = 0;
  let skipped = 0;

  while (true) {
    const batch = await ScrapeRecord.find({ providerId: { $exists: false } })
      .limit(BATCH_SIZE)
      .lean();

    if (!batch.length) break;

    const ops = batch.map((doc) => {
      const ctx = normalizeProviderContext({ hotelId: doc.hotelId });
      if (!ctx.providerId || !ctx.providerHotelId) {
        console.warn(`⚠️  无法解析 hotelId="${doc.hotelId}" 的 provider 信息，跳过 _id=${doc._id}`);
        skipped++;
        return null;
      }
      return {
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              providerId: ctx.providerId,
              providerHotelId: ctx.providerHotelId,
            },
          },
        },
      };
    }).filter(Boolean);

    if (ops.length) {
      await ScrapeRecord.bulkWrite(ops, { ordered: false });
      migrated += ops.length;
      console.log(`✅ 已迁移 ${migrated}/${total} (跳过 ${skipped})`);
    }
  }

  console.log(`\n✅ 迁移完成: ${migrated} 成功, ${skipped} 跳过`);
  process.exit(0);
}

migrate().catch((err) => {
  console.error('❌ 迁移失败:', err);
  process.exit(1);
});
