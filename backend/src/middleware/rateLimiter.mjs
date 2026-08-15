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
  message: { error: '请求过于频繁，请稍后再试' }
}));

export const authLimiter = (req, res, next) => next(); // 开发环境临时禁用，生产环境需恢复
