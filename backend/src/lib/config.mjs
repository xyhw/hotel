// src/utils/config.mjs
// 配置管理与初始化

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '../../');
const CONFIG_DIR = join(ROOT_DIR, 'config');
const DATA_DIR = join(ROOT_DIR, 'data');

// 默认监控酒店列表
const DEFAULT_HOTELS = [
  {
    id: 'WYN4514502',
    name: '维也纳国际酒店',
    brand: '维也纳国际',
    city: '郑州',
    location: '方特/河南海昌公园店'
  },
  {
    id: 'WYN4514501',
    name: '维也纳酒店',
    brand: '维也纳',
    city: '郑州',
    location: '河南电影小镇店'
  },
  {
    id: 'JJXRSEH803742',
    name: '凯里亚德酒店',
    brand: '凯里亚德',
    city: '郑州',
    location: '河南海昌公园店'
  }
];

// 确保目录存在
function ensureDirs() {
  [CONFIG_DIR, DATA_DIR, join(DATA_DIR, 'reports'), join(DATA_DIR, 'exports')].forEach((dir) => {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  });
}

// 加载酒店配置
function loadHotelsConfig() {
  ensureDirs();
  const configFile = join(CONFIG_DIR, 'hotels.json');

  try {
    if (!existsSync(configFile)) {
      writeFileSync(configFile, JSON.stringify(DEFAULT_HOTELS, null, 2));
      return DEFAULT_HOTELS;
    }

    const raw = readFileSync(configFile, 'utf-8');
    const parsed = JSON.parse(raw);

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_HOTELS;
    }

    return parsed.filter((h) => h && h.id);
  } catch (e) {
    console.warn(`[warn] 酒店配置加载失败，使用默认列表: ${e.message}`);
    return DEFAULT_HOTELS;
  }
}

export const config = {
  ROOT_DIR,
  CONFIG_DIR,
  DATA_DIR,
  REPORTS_DIR: join(DATA_DIR, 'reports'),
  EXPORTS_DIR: join(DATA_DIR, 'exports'),
  DB_FILE: join(DATA_DIR, 'jjhotel.json'),
  HOTELS: loadHotelsConfig(),
  
  // Playwright 配置
  PLAYWRIGHT: {
    headless: true,
    executablePath: '/usr/bin/chromium',
    timeout: 30000,
    waitForTimeout: 2500,   // 从1200提升到2500，确保Angular渲染完成
    maxRetries: 3
  },

  // 采集配置（反爬保护）
  SCRAPER: {
    concurrency: 1,         // 降低并发（从2→1），避免触发风控
    retryDelay: 3000,       // 重试延迟增加到3秒（从1秒→3秒）
    maxRetries: 2,          // 减少重试次数（从3→2），避免频繁请求
    requestDelay: 2000,     // 每次请求间隔2秒（新增）
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  },

  // 数据配置
  DATA: {
    checkInOffset: 0,       // 今天
    checkOutOffset: 1,      // 明天
    pageWaitTime: 2000,     // 增加页面等待时间（从1200→2000ms）
    analysisHistoryDays: 7  // 分析过去7天数据
  },

  // 预警配置
  ALERTS: {
    quotaDropThreshold: 5,    // 库存下降≥5间触发
    quotaCritical: 2,         // 库存≤2间为紧张
    priceChangePercent: 5     // 价格变化≥5%触发
  },

  // 携程登录态配置（T1）+ per-user 与调度频率约束（T4）
  CTRIP: {
    profileDir: join(DATA_DIR, 'ctrip-profile'),   // 系统 profile（搜索/探测/历史登录态，cookie+localStorage 等同密码，已 gitignore）
    profilesBaseDir: join(DATA_DIR, 'ctrip-profiles'), // per-user profile 基目录（T4：一人一 profile，data/ctrip-profiles/{userId}）
    // 全局最小采集间隔：任意两次携程酒店采集启动之间 ≥2min（用户硬性要求；队列层强制）
    minScrapeIntervalMs: Math.max(0, Number(process.env.CTRIP_MIN_SCRAPE_INTERVAL_MS || 2 * 60_000)),
    // 调度层每店复访间隔与抖动：4h + 0~60min 抖动 ≈ 4-6 次/天（设计文档 §3）
    revisitMs: Math.max(60 * 60_000, Number(process.env.CTRIP_REVISIT_MS || 4 * 60 * 60_000)),
    revisitJitterMs: Math.max(0, Number(process.env.CTRIP_REVISIT_JITTER_MS || 60 * 60_000)),
    // 每日采集入队额度：超出即停转人工（调度层对 scheduler 来源生效）
    dailyQuota: Math.max(1, Number(process.env.CTRIP_DAILY_QUOTA || 500)),
    loginUrl: 'https://passport.ctrip.com/user/login', // 登录页（二维码登录，由用户扫码完成）；根路径 / 实测 404
    probeHotelUrl:
      process.env.CTRIP_PROBE_HOTEL_URL ||
      'https://hotels.ctrip.com/hotels/119084256.html?cityid=95&checkIn=2026-10-15&checkOut=2026-10-16&crn=1&adult=2&children=0', // 登录态探测酒店
    loginTimeoutMs: 300000,   // 等待扫码超时：5 分钟
    headless: true            // NAS 无显示器 → 默认无头
  }
};

// 获取今天和明天的日期
export function getCheckInOutDates() {
  const today = new Date();
  const checkIn = today.toISOString().split('T')[0];
  const checkOut = new Date(today.getTime() + 86400000).toISOString().split('T')[0];
  return { checkIn, checkOut };
}

// 确保输出目录存在
export function ensureOutputDir(subDir = '') {
  const dir = subDir ? join(DATA_DIR, subDir) : DATA_DIR;
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export default config;
