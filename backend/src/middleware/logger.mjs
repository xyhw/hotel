// src/middleware/logger.mjs - 操作日志中间件
import OperationLog from '../models/OperationLog.mjs';

/**
 * 记录操作日志
 * @param {string} action - 操作类型
 * @param {Function} getDetail - (req, res, body) => detail object
 */
export function opLog(action, getDetail) {
  return (req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = function (body) {
      const isSuccess = res.statusCode < 400;
      const detail = getDetail ? getDetail(req, body) : {};
      OperationLog.create({
        userId:  req.user?._id,
        openid:  req.user?.openid,
        action,
        target:  detail.target || '',
        detail,
        ip:      req.ip || req.headers['x-forwarded-for'] || '',
        result:  isSuccess ? 'success' : 'fail',
        message: isSuccess ? '' : (body?.error || ''),
      }).catch(err => console.error('[opLog] write failed:', err.message));
      return originalJson(body);
    };
    next();
  };
}
