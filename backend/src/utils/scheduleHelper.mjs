// src/utils/scheduleHelper.mjs - 调度辅助工具
import dayjs from 'dayjs';
import SystemConfig from '../models/SystemConfig.mjs';
import { getPlanDefinition } from '../services/entitlements.mjs';
import { isInScrapePause } from './scrapeWindows.mjs';

// 默认值（SystemConfig 读不到时兜底）
const DEFAULTS = {
  scrape_window_start: 2,   // 夜间暂停开始（小时）
  scrape_window_end:   6,   // 夜间暂停结束（小时）
  scrape_window2_start: 8,  // 上午暂停开始（小时；2026-11-08 新增，房态退房后才更新）
  scrape_window2_end:   12, // 上午暂停结束（小时；start === end 禁用）
  interval_free:       120, // 免费版间隔（分钟）
  interval_pro:        30,
  interval_enterprise: 30,
  interval_api:        30,
};

// 从 SystemConfig 读取单个数字配置，读不到返回默认值
async function getCfg(key) {
  try {
    const doc = await SystemConfig.findOne({ key }).lean();
    if (doc && doc.value !== undefined && doc.value !== '') return Number(doc.value);
  } catch {}
  return DEFAULTS[key];
}

// 暂停窗口检查（支持后台动态配置）
export async function checkScrapeWindowAsync() {
  // 双停采窗口（2026-11-08）：夜间 02-06 + 上午 08-12（酒店下午退房、房态退房后才更新，
  // 上午采集性价比低——实测 19% 采集量仅换 4% 价格 + 8% 房态信息）。
  // start === end 或配置缺失时该窗口禁用；手动采集不走此门。
  const cfgs = await Promise.all([
    getCfg('scrape_window_start'), getCfg('scrape_window_end'),
    getCfg('scrape_window2_start'), getCfg('scrape_window2_end'),
  ]);
  const windows = [
    { start: cfgs[0], end: cfgs[1] },
    { start: cfgs[2], end: cfgs[3] },
  ];
  return !isInScrapePause(dayjs().hour(), windows);
}

// 同步版本（兜底用默认值，scheduler 首次加载时用）
export function checkScrapeWindow() {
  return !isInScrapePause(dayjs().hour(), [
    { start: DEFAULTS.scrape_window_start, end: DEFAULTS.scrape_window_end },
    { start: DEFAULTS.scrape_window2_start, end: DEFAULTS.scrape_window2_end },
  ]);
}

// 根据套餐获取采集间隔（分钟），优先读取套餐权益定义中的 monitorIntervalMin
export async function getScrapeIntervalMinAsync(plan) {
  const minLimit = await getMonitorIntervalMinLimit();
  try {
    const entitlements = await getPlanDefinition(plan || 'free');
    const n = Number(entitlements?.monitorIntervalMin);
    if (Number.isFinite(n) && n >= minLimit) return Math.floor(n);
  } catch {}

  const key = `interval_${plan}`;
  const fallback = await getCfg(key in DEFAULTS ? key : 'interval_free');
  return Math.max(minLimit, Number(fallback || DEFAULTS.interval_free));
}

async function getMonitorIntervalMinLimit() {
  try {
    const minCfg = await SystemConfig.findOne({ key: 'monitor_interval_min_limit' }).lean();
    const x = Number(minCfg?.value);
    if (Number.isFinite(x) && x >= 1) return Math.floor(x);
  } catch {}
  return 15;
}

// 同步版本（兜底）
export function getScrapeIntervalMin(plan) {
  const intervals = {
    free:       DEFAULTS.interval_free,
    pro:        DEFAULTS.interval_pro,
    enterprise: DEFAULTS.interval_enterprise,
    api:        DEFAULTS.interval_api,
  };
  return intervals[plan] ?? DEFAULTS.interval_free;
}
