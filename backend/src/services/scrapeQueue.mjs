// src/services/scrapeQueue.mjs
// 统一采集队列：所有采集任务（主采/竞争圈/未来7天）都作为 ScrapeJob 入队，由消费者按 provider 并发执行。
// 生产者调用 enqueueScrapeJob 入队；消费者 startScrapeQueueConsumer 启动循环拉取。
// 执行器（_dispatchJob）按 jobType 路由到 scrapeService 的执行函数（动态 import 避免循环依赖）。

import ScrapeJob from '../models/ScrapeJob.mjs';
import { normalizeProviderContext } from './providerCatalog.mjs';

// 消费者配置
const POLL_MS = Math.max(500, Number(process.env.SCRAPE_QUEUE_POLL_MS || 2000));
const MAX_RETRIES = Math.max(0, Number(process.env.SCRAPE_QUEUE_MAX_RETRIES || process.env.SCHEDULER_RETRY_MAX || 0));
const CONCURRENCY = {
  jinjiang: Math.max(1, Number(process.env.SCRAPE_QUEUE_CONCURRENCY_JINJIANG || 1)),
  huazhu: Math.max(1, Number(process.env.SCRAPE_QUEUE_CONCURRENCY_HUAZHU || 1)),
};

// 进程内状态
let _consumerRunning = false;
let _consumerTimer = null;
// 每个 provider 当前运行的 job Promise 集合
const _providerActive = new Map();
// job 完成回调（供 waitForJobCompletion 等待）
const _completionWaiters = new Map();

// ============ 生产者：入队 ============

/**
 * 入队采集任务
 * @param {Object} payload - ScrapeJob 字段（userId/hotelId/source/jobType/providerId 等）
 * @returns {Promise<ScrapeJob>}
 */
// v2 修复：测试形态酒店统一判定（唯一权威定义点，scheduler 从这里引用，保持单向依赖）。
// 背景：api-smoke 泄漏的假华住 ID（huazhu:HZTEST-）曾绕过 scheduler 旧护栏被持续调度，
// empty_room_list 连三触发通道冷却毒化全部真实华住采集。
export const TEST_HOTEL_ID_PATTERN = /^(TEST-HOTEL-|hr-test-|huazhu:HZTEST-)/i;

export function isTestHotel(hotel = {}) {
  const hotelId = String(hotel?.hotelId || hotel || '').trim();
  const name = String(hotel?.name || hotel?.hotelName || '').trim();
  return TEST_HOTEL_ID_PATTERN.test(hotelId) || /测试酒店|Test Hotel|联调测试/i.test(name);
}

// 入队侧护栏（双保险）：scheduler 已过滤，这里兜底 monitor_add 直触发等旁路
function rejectTestHotelPayload(payload = {}) {
  const hotelId = String(payload?.hotelId || payload?.hotel?.hotelId || '').trim();
  return TEST_HOTEL_ID_PATTERN.test(hotelId);
}

export async function enqueueScrapeJob(payload) {
  if (rejectTestHotelPayload(payload)) {
    throw new Error(`test_hotel_rejected:${String(payload?.hotelId || payload?.hotel?.hotelId || '')}`);
  }
  const job = await ScrapeJob.create({
    status: 'queued',
    jobType: 'main',
    providerId: '',
    priority: 0,
    ...payload,
  });
  // 立即触发一次轮询，减少等待
  _schedulePoll();
  return job;
}

/**
 * 主采成功后派生竞争圈采集 job（1 个 job 采 3 家）
 */
export async function enqueueCompetitorJob(parentJob, user, hotel, savedRecord, competitorHotelIds) {
  if (!Array.isArray(competitorHotelIds) || !competitorHotelIds.length) return null;
  const hotelCtx = normalizeProviderContext(hotel);
  return enqueueScrapeJob({
    userId: user._id,
    hotelId: hotel.hotelId,
    hotelName: hotel.name || hotel.hotelName || '',
    source: 'competitor',
    jobType: 'competitor',
    providerId: hotelCtx.providerId,
    parentJobId: parentJob._id,
    targetScrapeRecordId: savedRecord._id,
    competitorHotelIds,
    priority: parentJob.priority || 0,
    checkIn: parentJob.checkIn,
    checkOut: parentJob.checkOut,
  });
}

/**
 * 主采成功后派生未来7天采集 job（支持多目标写回 + 去重）
 * @param {Object} parentJob - 主采 ScrapeJob
 * @param {Object} user - 用户（取第一个订阅用户即可）
 * @param {Object} hotel - 酒店信息
 * @param {Object|Array} savedRecords - 单个 ScrapeRecord 或数组
 */
export async function enqueueFuture7dJob(parentJob, user, hotel, savedRecords = []) {
  const records = Array.isArray(savedRecords)
    ? savedRecords.filter(Boolean)
    : [savedRecords].filter(Boolean);
  if (!records.length) return null;

  // 去重检查：同一父任务已有 queued/running/success 的 future7d job 则跳过
  const exists = await ScrapeJob.exists({
    parentJobId: parentJob._id,
    jobType: 'future7d',
    status: { $in: ['queued', 'running', 'success'] },
  });
  if (exists) {
    console.log(`[queue] future7d job 已存在，跳过: parentJob=${parentJob._id}`);
    return null;
  }

  const recordIds = records
    .map(r => r?._id || r)
    .filter(Boolean)
    .map(id => String(id))
    .filter((id, i, arr) => arr.indexOf(id) === i);
  const hotelCtx = normalizeProviderContext(hotel);
  try {
    return await enqueueScrapeJob({
      userId: user._id,
      hotelId: hotel.hotelId,
      hotelName: hotel.name || hotel.hotelName || '',
      source: 'future7d',
      jobType: 'future7d',
      providerId: hotelCtx.providerId,
      parentJobId: parentJob._id,
      targetScrapeRecordId: recordIds[0],
      targetScrapeRecordIds: recordIds,
      priority: parentJob.priority || 0,
      checkIn: parentJob.checkIn,
      checkOut: parentJob.checkOut,
    });
  } catch (err) {
    if (err?.code === 11000) {
      console.log(`[queue] future7d job 已被并发创建，跳过: parentJob=${parentJob._id}`);
      return null;
    }
    throw err;
  }
}

// ============ 消费者：拉取+执行 ============

export function startScrapeQueueConsumer() {
  if (process.env.SCRAPE_QUEUE_DISABLED === 'true') return;
  if (_consumerRunning) return;
  _consumerRunning = true;
  console.log(`✅ 采集队列消费者已启动（轮询 ${POLL_MS}ms，并发 jj:${CONCURRENCY.jinjiang} hz:${CONCURRENCY.huazhu}）`);
  _schedulePoll();
}

export function stopScrapeQueueConsumer() {
  _consumerRunning = false;
  if (_consumerTimer) {
    clearTimeout(_consumerTimer);
    _consumerTimer = null;
  }
}

function _schedulePoll() {
  if (!_consumerRunning) return;
  if (_consumerTimer) return;
  _consumerTimer = setTimeout(async () => {
    _consumerTimer = null;
    try {
      await _pollOnce();
    } catch (err) {
      console.error('[queue] 轮询失败:', err?.message || err);
    }
    _schedulePoll();
  }, POLL_MS);
}

async function _pollOnce() {
  // 兼容历史 queued job：providerId 缺失时按 hotelId 前缀回填后再消费
  await ScrapeJob.updateMany(
    { status: 'queued', providerId: '' },
    [{ $set: { providerId: { $cond: [{ $regexMatch: { input: '$hotelId', regex: /^huazhu:/ } }, 'huazhu', 'jinjiang'] } } }],
  ).catch(() => {});

  // main/competitor/future7d 全部按 providerId 共用并发池，避免同 provider 过量请求
  for (const providerId of ['jinjiang', 'huazhu']) {
    const limit = CONCURRENCY[providerId] || 1;
    const active = _activeSet(providerId);
    while (active.size < limit) {
      const job = await _claimNextJob(providerId);
      if (!job) break;
      _runJob(providerId, job);
    }
  }
}

function _activeSet(key) {
  let set = _providerActive.get(key);
  if (!set) {
    set = new Set();
    _providerActive.set(key, set);
  }
  return set;
}

/**
 * 原子拉取一个 queued job 置 running（防并发重复消费）
 */
async function _claimNextJob(providerId) {
  const job = await ScrapeJob.findOneAndUpdate(
    { status: 'queued', providerId },
    {
      $set: {
        status: 'running',
        startedAt: new Date(),
        errorMessage: '',
        errorCode: '',
        errorLayer: '',
        channelUsed: '',
        channelChain: [],
        cooldownHit: false,
      },
    },
    { sort: { priority: -1, queuedAt: 1 }, new: true },
  ).exec();
  return job;
}

function _runJob(providerKey, job) {
  const active = _activeSet(providerKey);
  const promise = _executeJob(job).catch((err) => {
    console.error(`[queue] job ${job._id} 执行异常:`, err?.message || err);
  });
  active.add(promise);
  promise.finally(() => {
    active.delete(promise);
    if (!active.size) _providerActive.delete(providerKey);
    _schedulePoll();
  }).catch(() => {});
}

/**
 * 执行单个 job，按 jobType 路由
 */
async function _executeJob(job) {
  try {
    // 过期防护：checkIn 超出宽限期的任务执行只会写入误导性历史数据，直接失败不再重试
    const { isScrapeJobExpired } = await import('./scrapeService.mjs');
    if (isScrapeJobExpired(job)) {
      const err = new Error(`expired_queued_job: checkIn=${job.checkIn} 超过宽限期`);
      err.code = 'EXPIRED';
      throw err;
    }
    // 动态 import 避免循环依赖
    const scrapeService = await import('./scrapeService.mjs');
    if (job.jobType === 'main') {
      await scrapeService.executeMainJob(job);
    } else if (job.jobType === 'competitor') {
      await scrapeService.executeCompetitorJob(job);
      await _markDerivedJobSuccess(job);
    } else if (job.jobType === 'future7d') {
      await scrapeService.executeFuture7dJob(job);
      await _markDerivedJobSuccess(job);
    } else {
      throw new Error(`未知 jobType: ${job.jobType}`);
    }
    _notifyCompletion(job._id, { status: 'success' });
  } catch (err) {
    // 过期任务不重试（重试也不会变新鲜），直接终态
    if (String(err?.code || '').toUpperCase() === 'EXPIRED' || String(err?.message || '').includes('expired_queued_job')) {
      await _markJobFailed(job, err);
      _notifyCompletion(job._id, { status: 'failed', error: err });
      return;
    }
    if (Number(job.retryCount || 0) < MAX_RETRIES) {
      await ScrapeJob.findByIdAndUpdate(job._id, {
        status: 'queued',
        startedAt: null,
        finishedAt: null,
        retryCount: Number(job.retryCount || 0) + 1,
        errorMessage: err?.message || String(err),
      });
      console.warn(`[queue] job ${job._id} (${job.jobType}/${job.hotelName}) 重试 ${Number(job.retryCount || 0) + 1}/${MAX_RETRIES}`);
      return;
    }
    await _markJobFailed(job, err);
    _notifyCompletion(job._id, { status: 'failed', error: err });
  }
}

async function _markDerivedJobSuccess(job) {
  const finishedAt = new Date();
  await ScrapeJob.findByIdAndUpdate(job._id, {
    status: 'success',
    finishedAt,
    durationMs: finishedAt - new Date(job.queuedAt),
    errorMessage: '',
    errorCode: '',
    errorLayer: '',
  });
}

async function _markJobFailed(job, err) {
  const { normalizeErrorCode, normalizeErrorLayer } = await import('./scrapeService.mjs');
  const errorCode = normalizeErrorCode(err);
  const errorLayer = normalizeErrorLayer(err);
  const errorMessage = err?.message || String(err);
  const channelUsed = String(err?.channelUsed || '').toUpperCase();
  const channelChain = Array.isArray(err?.channelChain) ? err.channelChain.map((x) => String(x).toUpperCase()) : [];
  const cooldownHit = err?.cooldownHit === true;
  console.error(`[queue] job ${job._id} (${job.jobType}/${job.hotelName}) 失败: ${errorMessage} (code=${errorCode})`);
  await ScrapeJob.findByIdAndUpdate(job._id, {
    status: 'failed',
    finishedAt: new Date(),
    errorMessage,
    errorCode,
    errorLayer,
    channelUsed,
    channelChain,
    cooldownHit,
  }).catch(() => {});
}

function _notifyCompletion(jobId, result) {
  const waiter = _completionWaiters.get(String(jobId));
  if (waiter) {
    _completionWaiters.delete(String(jobId));
    waiter(result);
  }
}

/**
 * 等待 job 完成（供 manual 触发路径同步等待）
 * @param {string} jobId
 * @param {number} timeoutMs
 * @returns {Promise<{status: 'success'|'failed'|'timeout'}>}
 */
export async function waitForJobCompletion(jobId, timeoutMs = 90_000) {
  const id = String(jobId);
  const terminal = await ScrapeJob.findById(id, { status: 1, errorMessage: 1 }).lean();
  if (terminal?.status === 'success') return { status: 'success' };
  if (terminal?.status === 'failed') return { status: 'failed', error: new Error(terminal.errorMessage || 'job_failed') };

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      _completionWaiters.delete(id);
      resolve({ status: 'timeout' });
    }, timeoutMs);

    _completionWaiters.set(id, (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    });
  });
}

/**
 * 查询队列深度（监控用）
 */
export async function getQueueDepth() {
  const [queued, running] = await Promise.all([
    ScrapeJob.countDocuments({ status: 'queued' }),
    ScrapeJob.countDocuments({ status: 'running' }),
  ]);
  return { queued, running };
}
