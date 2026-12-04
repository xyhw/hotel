// src/aibot/start.mjs
// aibot 守护进程启动入口(PM2 第四应用 hotelradar-aibot)。
// 职责:连库 → 建连接池 → 启动守护进程 → 优雅退出。
// 与 backend 同库不同进程;长连接只在本进程建立(backend 绝不自建,否则会被新连接踢掉)。

import 'dotenv/config';
// 临时目录防护：本进程会启动浏览器采集，必须在任何浏览器模块之前执行
import '../util/tmpdirGuard.mjs';
import { connectDB } from '../config/db.mjs';
import { getAibotPool } from './connectionPool.mjs';
import { createDaemon } from './daemon.mjs';

async function main() {
  try {
    await connectDB();
  } catch (err) {
    console.error('[aibot] 数据库连接失败:', err.message);
    process.exit(1);
  }

  const pool = getAibotPool();
  const daemon = createDaemon({ pool });
  await daemon.start();

  const shutdown = async (signal) => {
    console.log(`[aibot] 收到 ${signal},优雅退出…`);
    try {
      await daemon.stop();
      await (await import('mongoose')).default.connection.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[aibot] 启动失败:', err);
  process.exit(1);
});
