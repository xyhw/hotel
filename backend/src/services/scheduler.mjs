// src/services/scheduler.mjs - 定时采集调度器
import cron from 'node-cron';
import User from '../models/User.mjs';
import MonitorList from '../models/MonitorList.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import { triggerScrape, triggerSharedScrape } from './scrapeService.mjs';
import { checkScrapeWindowAsync, getScrapeIntervalMinAsync } from '../utils/scheduleHelper.mjs';
import dayjs from 'dayjs';
import SystemConfig from '../models/SystemConfig.mjs';
import ScrapeJob from '../models/ScrapeJob.mjs';
import { enqueueFuture7dJob } from './scrapeQueue.mjs';

// 记录上次采集时间 Map<userId_hotelId, timestamp>
const lastScrapeMap = new Map();
let schedulerRunning = false;
const DEFAULT_SCHEDULER_CONFIG = {
  batchLimit: Math.max(1, Number(process.env.SCHEDULER_BATCH_LIMIT || 3)),
  jitterMinMs: Math.max(0, Number(process.env.SCHEDULER_JITTER_MIN_MS || 5000)),
  jitterMaxMs: Math.max(0, Number(process.env.SCHEDULER_JITTER_MAX_MS || 25000)),
  minRevisitMs: Math.max(5 * 60 * 1000, Number(process.env.SCHEDULER_MIN_REVISIT_MS || 30 * 60 * 1000)),
};
let cachedSchedulerConfig = null;
let cachedSchedulerConfigAt = 0;
const SCHEDULER_CONFIG_CACHE_MS = 30_000;
const schedulerMetrics = {
  lastRunAt: null,
  mergedHotels: 0,
  mergedSubscribers: 0,
  savedRequests: 0,
  sharedRuns: 0,
  singleRuns: 0,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randBetween(min, max) {
  if (max <= min) return min;
  return min + Math.floor(Math.random() * (max - min + 1));
}

async function getSchedulerConfig() {
  const now = Date.now();
  if (cachedSchedulerConfig && now - cachedSchedulerConfigAt < SCHEDULER_CONFIG_CACHE_MS) {
    return cachedSchedulerConfig;
  }

  try {
    const rows = await SystemConfig.find({
      key: {
        $in: [
          'scraper.scheduler.batchLimit',
          'scraper.scheduler.jitterMinMs',
          'scraper.scheduler.jitterMaxMs',
          'scraper.scheduler.minRevisitMs',
        ],
      },
    }).lean();
    const map = Object.fromEntries(rows.map((x) => [String(x.key), x.value]));
    cachedSchedulerConfig = {
      batchLimit: Math.max(1, Number(map['scraper.scheduler.batchLimit'] || DEFAULT_SCHEDULER_CONFIG.batchLimit)),
      jitterMinMs: Math.max(0, Number(map['scraper.scheduler.jitterMinMs'] || DEFAULT_SCHEDULER_CONFIG.jitterMinMs)),
      jitterMaxMs: Math.max(0, Number(map['scraper.scheduler.jitterMaxMs'] || DEFAULT_SCHEDULER_CONFIG.jitterMaxMs)),
      minRevisitMs: Math.max(5 * 60 * 1000, Number(map['scraper.scheduler.minRevisitMs'] || DEFAULT_SCHEDULER_CONFIG.minRevisitMs)),
    };
    cachedSchedulerConfig.jitterMaxMs = Math.max(cachedSchedulerConfig.jitterMinMs, cachedSchedulerConfig.jitterMaxMs);
  } catch {
    cachedSchedulerConfig = { ...DEFAULT_SCHEDULER_CONFIG };
  }

  cachedSchedulerConfigAt = now;
  return cachedSchedulerConfig;
}

function isTestHotel(hotel = {}) {
  const hotelId = String(hotel.hotelId || '').trim();
  const name = String(hotel.name || hotel.hotelName || '').trim();
  return /^TEST-HOTEL-/i.test(hotelId)
    || /^hr-test-/i.test(hotelId)
    || /测试酒店|Test Hotel|联调测试/i.test(name);
}

export function getSchedulerMetrics() {
  return { ...schedulerMetrics };
}

export function startScheduler() {
  // 每10分钟检查一次，由套餐配置决定是否真正触发
  cron.schedule('*/10 * * * *', async () => {
    if (schedulerRunning) {
      console.warn('[scheduler] 上一轮尚未结束，跳过本轮');
      return;
    }

    schedulerRunning = true;
    try {
      if (!await checkScrapeWindowAsync()) {
        console.log('[scheduler] 暂停窗口（按后台配置），跳过');
        return;
      }
      await runScheduledScrapeOnce();
    } catch (err) {
      console.error('[scheduler] 调度执行失败:', err.message);
    } finally {
      schedulerRunning = false;
    }
  });

  console.log('✅ 采集调度器已启动（每10分钟检查一次）');
  // 启动未来7天采集调度器
  startFuture7dScheduler();

}

export async function runScheduledScrapeOnce() {
  const now = Date.now();
  const schedulerCfg = await getSchedulerConfig();
  console.log(`[scheduler] ${dayjs().format('HH:mm')} 开始调度检查...`);

  const users = await User.find({ isActive: true }).lean();
  const globalDueMap = new Map();

  for (const user of users) {
    const intervalMs = (await getScrapeIntervalMinAsync(user.plan)) * 60 * 1000;
    const hotels = await MonitorList.find({ userId: user._id, isActive: true }).lean();
    const prodHotels = hotels.filter((h) => !isTestHotel(h));
    const skippedTestHotels = hotels.length - prodHotels.length;
    if (skippedTestHotels > 0) {
      console.log(`[scheduler] 用户 ${user._id} 跳过测试酒店 ${skippedTestHotels} 家`);
    }
    if (!prodHotels.length) continue;

    const hotelIds = prodHotels.map(h => h.hotelId);
    const latestRecords = await ScrapeRecord.aggregate([
      { $match: { userId: user._id, hotelId: { $in: hotelIds } } },
      { $sort: { scrapedAt: -1 } },
      {
        $group: {
          _id: '$hotelId',
          scrapedAt: { $first: '$scrapedAt' },
        }
      }
    ]);
    const persistedLastMap = new Map(
      latestRecords.map(r => [String(r._id), new Date(r.scrapedAt).getTime()])
    );

    const due = prodHotels.filter(h => {
      const key = `${user._id}_${h.hotelId}`;
      const memoryLast = lastScrapeMap.get(key) || 0;
      const persistedLast = persistedLastMap.get(String(h.hotelId)) || 0;
      const last = Math.max(memoryLast, persistedLast);
      const safeInterval = Math.max(intervalMs, schedulerCfg.minRevisitMs);
      return now - last >= safeInterval;
    });

    if (!due.length) continue;

    due.sort((a, b) => {
      const aLast = Math.max(lastScrapeMap.get(`${user._id}_${a.hotelId}`) || 0, persistedLastMap.get(String(a.hotelId)) || 0);
      const bLast = Math.max(lastScrapeMap.get(`${user._id}_${b.hotelId}`) || 0, persistedLastMap.get(String(b.hotelId)) || 0);
      return aLast - bLast;
    });

    const batch = due.slice(0, schedulerCfg.batchLimit);
    console.log(`[scheduler] 用户 ${user._id}（${user.plan}）本轮待触发 ${batch.length}/${due.length} 家酒店采集`);

    for (const hotel of batch) {
      const dedupeKey = `${hotel.hotelId}__${dayjs().format('YYYY-MM-DD')}`;
      const existing = globalDueMap.get(dedupeKey);
      const subscriber = {
        user,
        hotel,
        userHotelKey: `${user._id}_${hotel.hotelId}`,
        dueAt: Math.max(lastScrapeMap.get(`${user._id}_${hotel.hotelId}`) || 0, persistedLastMap.get(String(hotel.hotelId)) || 0),
      };

      if (existing) {
        existing.subscribers.push(subscriber);
      } else {
        globalDueMap.set(dedupeKey, {
          dedupeKey,
          hotelId: hotel.hotelId,
          hotel,
          subscribers: [subscriber],
          dueAt: subscriber.dueAt,
        });
      }
    }
  }

  const mergedTasks = [...globalDueMap.values()]
    .sort((a, b) => a.dueAt - b.dueAt)
    .slice(0, schedulerCfg.batchLimit);

  const mergedSubscribers = mergedTasks.reduce((sum, task) => sum + task.subscribers.length, 0);
  const savedRequests = mergedTasks.reduce((sum, task) => sum + Math.max(0, task.subscribers.length - 1), 0);
  schedulerMetrics.lastRunAt = new Date();
  schedulerMetrics.mergedHotels = mergedTasks.length;
  schedulerMetrics.mergedSubscribers = mergedSubscribers;
  schedulerMetrics.savedRequests = savedRequests;
  schedulerMetrics.sharedRuns = mergedTasks.filter((task) => task.subscribers.length > 1).length;
  schedulerMetrics.singleRuns = mergedTasks.filter((task) => task.subscribers.length === 1).length;

  console.log(`[scheduler] 本轮合并后触发 ${mergedTasks.length} 家唯一酒店采集，关联订阅 ${mergedSubscribers}，节省重复请求 ${savedRequests}`);

  for (const task of mergedTasks) {
    const jitter = randBetween(schedulerCfg.jitterMinMs, schedulerCfg.jitterMaxMs);
    if (jitter > 0) {
      console.log(`[scheduler] ${task.hotelId} 等待抖动 ${jitter}ms 后采集（订阅用户 ${task.subscribers.length}）`);
      await sleep(jitter);
    }

    try {
      if (task.subscribers.length === 1) {
        const subscriber = task.subscribers[0];
        await triggerScrape(subscriber.user, [subscriber.hotel], { manual: false, source: 'scheduler' });
      } else {
        await triggerSharedScrape(task.subscribers, task.hotel, { manual: false, source: 'scheduler' });
      }
      // 入队成功即更新内存时间，避免下轮重复入队；持久化 scrapedAt 由消费者执行成功后更新
      for (const subscriber of task.subscribers) {
        lastScrapeMap.set(subscriber.userHotelKey, Date.now());
      }
    } catch (err) {
      console.error(`[scheduler] 合并采集 ${task.hotelId} 失败:`, err.message);
    }
  }
}

// 未来 7 天采集定时任务
let future7dSchedulerRunning = false;
let lastFuture7dRunDate = null; // 记录上次运行日期，确保每天只运行一次

async function getFuture7dConfig() {
  try {
    const rows = await SystemConfig.find({
      key: { $in: ['future7d.enabled', 'future7d.hour', 'future7d.minute'] }
    }).lean();
    
    const config = {
      enabled: true,
      hour: 15, // 默认下午 3 点
      minute: 0,
    };
    
    for (const row of rows) {
      if (row.key === 'future7d.enabled') config.enabled = row.value;
      if (row.key === 'future7d.hour') config.hour = Math.max(0, Math.min(23, Number(row.value) || 15));
      if (row.key === 'future7d.minute') config.minute = Math.max(0, Math.min(59, Number(row.value) || 0));
    }
    
    return config;
  } catch (err) {
    console.error('[scheduler] 获取未来7天配置失败:', err.message);
    return { enabled: true, hour: 15, minute: 0 };
  }
}

async function runFuture7dScrapeOnce() {
  const today = dayjs().format('YYYY-MM-DD');
  
  // 检查今天是否已经运行过
  if (lastFuture7dRunDate === today) {
    console.log(`[scheduler] 未来7天采集今天已运行，跳过`);
    return;
  }
  
  console.log(`[scheduler] 开始未来7天采集...`);
  
  const users = await User.find({ isActive: true }).lean();
  let successCount = 0;
  let failCount = 0;
  const groupedByParent = new Map();

  for (const user of users) {
    try {
      const monitors = await MonitorList.find({ userId: user._id, isActive: true }).lean();
      if (!monitors.length) continue;

      // 每天兜底：收集尚无 futurePrices 的最新主采记录
      for (const hotel of monitors) {
        const latestRecord = await ScrapeRecord.findOne({ userId: user._id, hotelId: hotel.hotelId })
          .sort({ scrapedAt: -1 }).lean();
        if (!latestRecord || (Array.isArray(latestRecord.futurePrices) && latestRecord.futurePrices.length)) continue;
        const parentJob = await ScrapeJob.findOne({
          $or: [
            { userId: user._id },
            { sharedUserIds: user._id },
          ],
          hotelId: hotel.hotelId,
          jobType: 'main',
          status: 'success',
          checkIn: latestRecord.checkIn || latestRecord.date,
        }).sort({ finishedAt: -1 }).lean();
        if (!parentJob) continue;
        const key = String(parentJob._id);
        if (!groupedByParent.has(key)) {
          groupedByParent.set(key, { parentJob, user, hotel, records: [] });
        }
        groupedByParent.get(key).records.push(latestRecord);
      }
    } catch (err) {
      console.error(`[scheduler] 用户 ${user._id} 未来7天采集失败:`, err.message);
      failCount++;
    }
  }

  // 同一共享父任务的多个订阅记录合并为一个 future7d job
  for (const { parentJob, user, hotel, records } of groupedByParent.values()) {
    try {
      const job = await enqueueFuture7dJob(parentJob, user, hotel, records);
      if (job) successCount++;
    } catch (err) {
      console.error(`[scheduler] 父任务 ${parentJob._id} 未来7天采集失败:`, err.message);
      failCount++;
    }
  }
  
  // 更新上次运行日期
  lastFuture7dRunDate = today;
  console.log(`[scheduler] 未来7天采集完成：成功 ${successCount}，失败 ${failCount}`);
}

function startFuture7dScheduler() {
  // 每分钟检查一次，看是否到达配置的采集时间
  cron.schedule('* * * * *', async () => {
    if (future7dSchedulerRunning) {
      return;
    }
    
    const config = await getFuture7dConfig();
    if (!config.enabled) {
      return;
    }
    
    const now = dayjs();
    const currentHour = now.hour();
    const currentMinute = now.minute();
    
    // 检查是否到达配置的采集时间
    if (currentHour === config.hour && currentMinute === config.minute) {
      future7dSchedulerRunning = true;
      try {
        await runFuture7dScrapeOnce();
      } catch (err) {
        console.error('[scheduler] 未来7天采集执行失败:', err.message);
      } finally {
        future7dSchedulerRunning = false;
      }
    }
  });
  
  console.log('✅ 未来7天采集调度器已启动');
}
