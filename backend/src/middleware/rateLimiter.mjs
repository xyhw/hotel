// src/middleware/rateLimiter.mjs
import rateLimit from 'express-rate-limit';

function withLimiterDefaults(config) {
  return {
    standardHeaders: true,
    legacyHeaders: false,
    // 反向代理下优先读取 x-forwarded-for 的首个 IP
    keyGenerator: (req) => {
      const fwd = req.headers['x-forwarded-for'];
      if (typeof fwd === 'string' && fwd.length > 0) {
        return fwd.split(',')[0].trim();
      }
      return req.ip;
    },
    ...config,
  };
}

export const apiLimiter = rateLimit(withLimiterDefaults({
  windowMs: 15 * 60 * 1000, // 15分钟
  max: 200,
  message: { error: '请求过于频繁，请稍后再试' },
  // 健康检查探针豁免限流：避免监控/验收脚本被同 IP 的高频业务请求挤爆窗口后误伤
  skip: (req) => req.path === '/health' || req.originalUrl === '/api/health'
}));

export const authLimiter = process.env.NODE_ENV === 'test'
  ? (req, res, next) => next() // 测试环境放通,避免单测并发报 429
  : rateLimit(withLimiterDefaults({
      windowMs: 15 * 60 * 1000, // 15分钟
      max: 30, // 防暴力破解与频繁撞库
      message: { error: '登录与认证请求过于频繁，请稍后再试' },
    }));
