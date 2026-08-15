// src/utils/scheduleHelper.mjs - 调度辅助工具
import dayjs from 'dayjs';
import SystemConfig from '../models/SystemConfig.mjs';
import { getPlanDefinition } from '../services/entitlements.mjs';

// 默认值（SystemConfig 读不到时兜底）
const DEFAULTS = {
  scrape_window_start: 2,   // 暂停开始（小时）
  scrape_window_end:   6,   // 暂停结束（小时）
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
  const [start, end] = await Promise.all([
    getCfg('scrape_window_start'),
    getCfg('scrape_window_end'),
  ]);
  const hour = dayjs().hour();
  return !(hour >= start && hour < end);
}

// 同步版本（兜底用默认值，scheduler 首次加载时用）
export function checkScrapeWindow() {
  const hour = dayjs().hour();
  return !(hour >= DEFAULTS.scrape_window_start && hour < DEFAULTS.scrape_window_end);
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
