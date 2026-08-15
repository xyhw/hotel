/**
 * 参数校验中间件
 * 用于校验 API 请求参数的边界和有效性
 */

/**
 * 参数边界定义
 */
const PARAM_BOUNDS = {
  // pointAdvice 参数
  soldOutHold: { min: 0, max: 100, type: 'number' },
  gapVsNearbyUp: { min: -100, max: 0, type: 'number' },
  gapVsNearbyDown: { min: 0, max: 100, type: 'number' },

  // rangeAdvice 参数（future7d）
  holdOrUpSoldOutAvg: { min: 0, max: 100, type: 'number' },
  holdOrUpTightRate: { min: 0, max: 100, type: 'number' },
  weekendPremiumUp: { min: 0, max: 100, type: 'number' },
  gapVsNearbyUp: { min: -100, max: 0, type: 'number' },

  // aiAdvice 参数
  confidenceBase: { min: 0, max: 100, type: 'number' },
  confidenceSampleBonus: { min: 0, max: 50, type: 'number' },
  confidenceNearbyBonus: { min: 0, max: 50, type: 'number' },
  confidenceVolatilityBonus: { min: 0, max: 20, type: 'number' },
  confidenceLlmBonus: { min: 0, max: 20, type: 'number' },
  demandLevelHigh: { min: 0, max: 100, type: 'number' },
  demandLevelMedium: { min: 0, max: 100, type: 'number' },
  demandLevelLow: { min: 0, max: 100, type: 'number' },

  // alerts 参数
  priceVolatilityThreshold: { min: 0, max: 100, type: 'number' },
  inventoryLowThreshold: { min: 0, max: 100, type: 'number' },
  nearbyPriceChangeThreshold: { min: 0, max: 100, type: 'number' },
};

/**
 * 校验单个参数
 * @param {string} paramName - 参数名
 * @param {any} value - 参数值
 * @returns {Object} - 校验结果 { valid: boolean, error: string }
 */
function validateParam(paramName, value) {
  const bounds = PARAM_BOUNDS[paramName];
  if (!bounds) {
    return { valid: true };
  }

  // 如果值为 undefined，跳过校验
  if (value === undefined) {
    return { valid: true };
  }

  // 类型校验
  if (bounds.type === 'number' && typeof value !== 'number') {
    return { valid: false, error: `${paramName} 必须是数字` };
  }

  // 边界校验
  if (value < bounds.min || value > bounds.max) {
    return { valid: false, error: `${paramName} 必须在 ${bounds.min} 到 ${bounds.max} 之间` };
  }

  return { valid: true };
}

/**
 * 校验参数对象
 * @param {Object} params - 参数对象
 * @param {Array<string>} paramNames - 需要校验的参数名列表
 * @returns {Object} - 校验结果 { valid: boolean, errors: Array<string> }
 */
function validateParams(params, paramNames) {
  const errors = [];

  for (const paramName of paramNames) {
    if (params[paramName] !== undefined) {
      const result = validateParam(paramName, params[paramName]);
      if (!result.valid) {
        errors.push(result.error);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * 参数校验中间件
 * @param {Object} options - 配置选项
 * @param {Array<string>} options.paramNames - 需要校验的参数名列表
 * @param {string} options.location - 参数位置（body、query、params）
 */
export function validateParamsMiddleware(options = {}) {
  const { paramNames = [], location = 'body' } = options;

  return (req, res, next) => {
    const params = location === 'body' ? req.body : location === 'query' ? req.query : req.params;
    const result = validateParams(params, paramNames);

    if (!result.valid) {
      return res.status(400).json({
        error: '参数校验失败',
        errors: result.errors,
      });
    }

    next();
  };
}

/**
 * 校验 pointAdvice 参数
 */
export function validatePointAdviceParams(req, res, next) {
  const paramNames = ['soldOutHold', 'gapVsNearbyUp', 'gapVsNearbyDown'];
  const result = validateParams(req.body, paramNames);

  if (!result.valid) {
    return res.status(400).json({
      error: '参数校验失败',
      errors: result.errors,
    });
  }

  next();
}

/**
 * 校验 rangeAdvice 参数
 */
export function validateRangeAdviceParams(req, res, next) {
  const paramNames = ['holdOrUpSoldOutAvg', 'holdOrUpTightRate', 'weekendPremiumUp', 'gapVsNearbyUp'];
  const result = validateParams(req.body, paramNames);

  if (!result.valid) {
    return res.status(400).json({
      error: '参数校验失败',
      errors: result.errors,
    });
  }

  next();
}

/**
 * 校验 aiAdvice 参数
 */
export function validateAiAdviceParams(req, res, next) {
  const paramNames = [
    'confidenceBase',
    'confidenceSampleBonus',
    'confidenceNearbyBonus',
    'confidenceVolatilityBonus',
    'confidenceLlmBonus',
    'demandLevelHigh',
    'demandLevelMedium',
    'demandLevelLow',
  ];
  const result = validateParams(req.body, paramNames);

  if (!result.valid) {
    return res.status(400).json({
      error: '参数校验失败',
      errors: result.errors,
    });
  }

  next();
}

/**
 * 校验 alerts 参数
 */
export function validateAlertsParams(req, res, next) {
  const paramNames = ['priceVolatilityThreshold', 'inventoryLowThreshold', 'nearbyPriceChangeThreshold'];
  const result = validateParams(req.body, paramNames);

  if (!result.valid) {
    return res.status(400).json({
      error: '参数校验失败',
      errors: result.errors,
    });
  }

  next();
}

export default {
  validateParamsMiddleware,
  validatePointAdviceParams,
  validateRangeAdviceParams,
  validateAiAdviceParams,
  validateAlertsParams,
  PARAM_BOUNDS,
};

export { PARAM_BOUNDS, validateParam, validateParams };
