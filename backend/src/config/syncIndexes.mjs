// src/config/syncIndexes.mjs
// 启动时把 Mongoose schema 声明的索引同步到 MongoDB。
// 背景：autoIndex 只覆盖首次建索引，新追加到 schema 的索引（例如
// ScrapeJob 的 future7d 去重唯一索引）不会自动补建，导致代码与库不一致。
// 用 syncIndexes 兜底：每次启动比对 schema 与库内索引，补齐缺失项。
import mongoose from 'mongoose';
import ScrapeJob from '../models/ScrapeJob.mjs';
import AibotBot from '../models/AibotBot.mjs';
import AibotBinding from '../models/AibotBinding.mjs';
import UserGroup from '../models/UserGroup.mjs';
import AibotIdentity from '../models/AibotIdentity.mjs';

// 汇总所有需要同步索引的模型
// AibotBot: botId 全局唯一索引(防两账号同凭证双连接互踢)
// UserGroup: name 唯一 + botRef 唯一稀疏索引(一机器人只归一组)
// AibotIdentity: botRef+wecomUserid 条件唯一索引(同一机器人下 active 身份唯一)
const MODELS = [ScrapeJob, AibotBot, AibotBinding, UserGroup, AibotIdentity];

export async function syncMongoIndexes() {
  if (process.env.MONGO_SYNC_INDEXES === 'false') {
    console.log('⏭️  索引同步已禁用 (MONGO_SYNC_INDEXES=false)');
    return;
  }
  console.log('🗂️  同步 MongoDB 索引...');
  for (const model of MODELS) {
    try {
      // 集合不存在时 syncIndexes 会报 ns does not exist，先确保集合已建
      // （createCollection 幂等，集合已存在时 no-op）
      await model.createCollection().catch(() => {});
      const modelIndexes = await model.syncIndexes();
      if (modelIndexes && modelIndexes.length) {
        console.log(`✅ 已创建/更新 ${model.modelName} 索引: ${modelIndexes.join(', ')}`);
      }
    } catch (err) {
      // syncIndexes 失败不应阻止启动（索引缺失只影响并发去重的效率，不阻塞主体功能）
      console.warn(`⚠️  ${model.modelName} 索引同步失败（继续启动）:`, err.message);
    }
  }
}