// src/utils/retry.mjs
// 错误重试工具

import { logger } from './logger.mjs';

/**
 * 延迟函数
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 指数退避重试
 * @param {Function} fn - 要执行的异步函数
 * @param {Object} options - 配置选项
 * @param {number} options.maxRetries - 最大重试次数（默认3）
 * @param {number} options.baseDelay - 基础延迟时间ms（默认1000）
 * @param {number} options.maxDelay - 最大延迟时间ms（默认10000）
 * @param {Function} options.shouldRetry - 判断是否应该重试的函数
 * @param {string} options.taskName - 任务名称（用于日志）
 */
export async function retryWithBackoff(fn, options = {}) {
  const {
    maxRetries = 3,
    baseDelay = 1000,
    maxDelay = 10000,
    shouldRetry = () => true,
    taskName = '任务'
  } = options;

  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await fn();
      
      if (attempt > 0) {
        logger.success(`${taskName} 重试成功 (第${attempt}次重试)`);
      }
      
      return result;
      
    } catch (error) {
      lastError = error;
      
      // 最后一次尝试失败
      if (attempt === maxRetries) {
        logger.error(`${taskName} 失败，已达最大重试次数 (${maxRetries})`);
        throw error;
      }
      
      // 检查是否应该重试
      if (!shouldRetry(error)) {
        logger.error(`${taskName} 失败，错误不可重试: ${error.message}`);
        throw error;
      }
      
      // 计算延迟时间（指数退避）
      const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
      
      logger.warn(`${taskName} 失败 (第${attempt + 1}/${maxRetries + 1}次尝试): ${error.message}`);
      logger.info(`等待 ${delay}ms 后重试...`);
      
      await sleep(delay);
    }
  }

  throw lastError;
}

/**
 * 批量重试（并发控制）
 * @param {Array} tasks - 任务数组
 * @param {Function} taskFn - 任务执行函数
 * @param {Object} options - 配置选项
 * @param {number} options.concurrency - 并发数（默认5）
 * @param {number} options.maxRetries - 每个任务的最大重试次数
 */
export async function retryBatch(tasks, taskFn, options = {}) {
  const {
    concurrency = 5,
    maxRetries = 3,
    baseDelay = 1000,
    shouldRetry = () => true
  } = options;

  const results = [];
  const queue = [...tasks];
  const running = new Set();

  async function runTask(task, index) {
    try {
      const result = await retryWithBackoff(
        () => taskFn(task),
        {
          maxRetries,
          baseDelay,
          shouldRetry,
          taskName: `任务 ${index + 1}/${tasks.length}`
        }
      );
      
      return { ok: true, data: result, task };
      
    } catch (error) {
      return { ok: false, error: error.message, task };
    }
  }

  while (queue.length > 0 || running.size > 0) {
    // 启动新任务直到达到并发限制
    while (running.size < concurrency && queue.length > 0) {
      const task = queue.shift();
      const index = tasks.indexOf(task);
      const promise = runTask(task, index);
      
      running.add(promise);
      
      promise.finally(() => {
        running.delete(promise);
      });
    }

    // 等待任意一个任务完成
    if (running.size > 0) {
      const result = await Promise.race(running);
      results.push(result);
    }
  }

  return results;
}

/**
 * 常见错误判断函数
 */
export const ErrorCheckers = {
  // 网络错误应该重试
  isNetworkError: (error) => {
    const networkErrors = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET'];
    return networkErrors.some(code => error.message?.includes(code));
  },

  // HTTP 5xx 错误应该重试
  isServerError: (error) => {
    return error.response?.status >= 500 && error.response?.status < 600;
  },

  // HTTP 429 (限流) 应该重试
  isRateLimitError: (error) => {
    return error.response?.status === 429;
  },

  // 组合判断：可重试的错误
  isRetryable: (error) => {
    return ErrorCheckers.isNetworkError(error) ||
           ErrorCheckers.isServerError(error) ||
           ErrorCheckers.isRateLimitError(error);
  }
};

export default {
  retryWithBackoff,
  retryBatch,
  ErrorCheckers
};