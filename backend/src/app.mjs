// src/app.mjs - HotelRadar 后端主入口
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB } from './config/db.mjs';
import { connectRedis } from './config/redis.mjs';
import authRoutes from './routes/auth.mjs';
import hotelRoutes from './routes/hotels.mjs';
import monitorRoutes from './routes/monitor.mjs';
import reportRoutes from './routes/reports.mjs';
import alertRoutes from './routes/alerts.mjs';
import creditRoutes from './routes/credits.mjs';
import legacyOrderRoutes from './routes/orders.mjs';
import aiAdviceRoutes from './routes/aiAdvice.mjs';
import uiRoutes from './routes/ui.mjs';
import wechatRoutes from './routes/wechat.mjs';
import aibotRoutes from './routes/aibot.mjs';
import userCtripRoutes from './routes/ctrip.mjs';
import { errorHandler } from './middleware/errorHandler.mjs';
import { apiLimiter } from './middleware/rateLimiter.mjs';
import adminRoutes from './routes/admin.mjs';
import { startScheduler } from './services/scheduler.mjs';
import { startScrapeQueueConsumer } from './services/scrapeQueue.mjs';

const app = express();
const PORT = process.env.PORT || 3000;
const ENABLE_SCHEDULER = String(process.env.ENABLE_SCHEDULER || '').toLowerCase() === 'true';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIST_DIR = process.env.WEB_DIST_DIR || path.resolve(__dirname, '../public');
const hasWebDist = fs.existsSync(path.join(WEB_DIST_DIR, 'index.html'));

// 反向代理场景下启用真实 IP（如 Nginx / Docker ingress）
app.set('trust proxy', 1);
// 动态 API 不应走浏览器协商缓存，否则 axios 会把 304 当失败处理。
app.set('etag', false);

// CORS 白名单（逗号分隔）
const rawOrigins = process.env.CORS_ORIGIN || '*';
const allowedOrigins = rawOrigins === '*'
  ? '*'
  : rawOrigins.split(',').map(s => s.trim()).filter(Boolean);
const corsOptions = allowedOrigins === '*'
  ? { origin: '*' } // 通配符模式下不启用 credentials，避免浏览器拦截
  : { origin: allowedOrigins, credentials: true };

// 中间件
app.use(helmet());
app.use(cors(corsOptions));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use('/api', (req, res, next) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Surrogate-Control': 'no-store',
  });
  next();
});
app.use('/api', apiLimiter);

// 路由
app.use('/api/auth', authRoutes);
app.use('/api/hotels', hotelRoutes);
app.use('/api/monitor', monitorRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/credits', creditRoutes);
// Legacy cash-order compatibility routes. New package purchases should use /api/credits.
app.use('/api/orders', legacyOrderRoutes);
app.use('/api/ai-advice', aiAdviceRoutes);
app.use('/api/ui', uiRoutes);
app.use('/api/wechat', wechatRoutes);
app.use('/api/aibot', aibotRoutes);
// T7：用户端「我的-携程账号绑定」（会话状态/自助绑定/失效检测；鉴权在路由内）
app.use('/api/ctrip', userCtripRoutes);
app.use('/api/admin', adminRoutes);

// 健康检查:版本号读取失败不阻断启动(仅用于展示)
const APP_VERSION = (() => {
  try {
    const { version } = JSON.parse(
      fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    return version;
  } catch {
    return 'unknown';
  }
})();
const healthHandler = (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: APP_VERSION,
    env: process.env.NODE_ENV || 'development'
  });
};

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// 前端静态资源（可选，生产一体化部署时启用）
if (hasWebDist) {
  app.use(express.static(WEB_DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/health' || req.path === '/api/health') {
      return next();
    }
    return res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
  });
}

// 404
app.use((_req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// 错误处理
app.use(errorHandler);

// 启动
async function start() {
  try {
    await connectDB();

    // 启动时把 schema 声明的索引同步到 MongoDB（例如 future7d 去重唯一索引）
    try {
      const { syncMongoIndexes } = await import('./config/syncIndexes.mjs');
      await syncMongoIndexes();
    } catch (e) {
      console.error('⚠️ 索引同步失败，继续启动:', e.message);
    }

    // 回收上次进程异常退出遗留的僵尸采集任务（queued/running），最终一致性清理
    try {
      const { reapOrphanedScrapeJobs } = await import('./services/scrapeService.mjs');
      await reapOrphanedScrapeJobs();
    } catch (e) {
      console.error('⚠️ 回收僵尸采集任务失败，继续启动:', e.message);
    }

    // Redis 允许降级：连接失败时仍可提供核心 API（缓存/队列功能受限）
    try {
      await connectRedis();
    } catch (redisErr) {
      console.error('⚠️ Redis 连接失败，服务以降级模式启动:', redisErr.message);
    }

    app.listen(PORT, () => {
      console.log(`🚀 HotelRadar API 运行在 http://localhost:${PORT}`);
      // 队列消费者始终启动，保证 manual/monitor_add 入队任务即使 scheduler 关闭也能执行
      startScrapeQueueConsumer();
      if (ENABLE_SCHEDULER) {
        console.log('🕒 Scheduler: enabled');
        startScheduler();
      } else {
        console.log('🕒 Scheduler: disabled');
      }
    });
  } catch (err) {
    console.error('启动失败:', err);
    process.exit(1);
  }
}

start();

export default app;
