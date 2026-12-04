// src/core/scraper.mjs
// 采集引擎 — 反爬优先：H5 主链，浏览器低频兜底，PC 受控补位

import { logger } from './logger.mjs';
import { sleep } from './helpers.mjs';
import { config } from './config.mjs';
import * as h5Api from './jj-h5-api.mjs';
import * as pcApi from './jj-api.mjs';
import * as huazhuApi from './huazhu-api.mjs';
import * as browserFallback from './browser-fallback-stub.mjs';
import { retryWithBackoff } from './retry.mjs';
import { withStayDates } from '../utils/hotel-url.mjs';
import SystemConfig from '../models/SystemConfig.mjs';
import { buildStoredHotelId, normalizeProviderContext } from '../services/providerCatalog.mjs';
import { normalizeProviderDistanceMeters } from '../services/providerDistance.mjs';

const LEGACY_CHANNEL_DEFAULTS = {
  h5: {
    delayMinMs: Math.max(0, Number(process.env.SCRAPER_H5_DELAY_MIN_MS || 1500)),
    delayMaxMs: Math.max(0, Number(process.env.SCRAPER_H5_DELAY_MAX_MS || 4000)),
    cooldownMs: Math.max(60_000, Number(process.env.SCRAPER_H5_COOLDOWN_MS || 15 * 60_000)),
    maxCooldownMs: Math.max(15 * 60_000, Number(process.env.SCRAPER_H5_MAX_COOLDOWN_MS || 2 * 60 * 60_000)),
  },
  pc: {
    delayMinMs: Math.max(0, Number(process.env.SCRAPER_PC_DELAY_MIN_MS || 3000)),
    delayMaxMs: Math.max(0, Number(process.env.SCRAPER_PC_DELAY_MAX_MS || 7000)),
    cooldownMs: Math.max(60_000, Number(process.env.SCRAPER_PC_COOLDOWN_MS || 30 * 60_000)),
    maxCooldownMs: Math.max(30 * 60_000, Number(process.env.SCRAPER_PC_MAX_COOLDOWN_MS || 2 * 60 * 60_000)),
  },
  browser: {
    delayMinMs: Math.max(0, Number(process.env.SCRAPER_BROWSER_DELAY_MIN_MS || 5000)),
    delayMaxMs: Math.max(0, Number(process.env.SCRAPER_BROWSER_DELAY_MAX_MS || 12000)),
    cooldownMs: Math.max(60_000, Number(process.env.SCRAPER_BROWSER_COOLDOWN_MS || 10 * 60_000)),
    maxCooldownMs: Math.max(10 * 60_000, Number(process.env.SCRAPER_BROWSER_MAX_COOLDOWN_MS || 60 * 60_000)),
  },
};

let cachedChannelConfig = null;
let cachedChannelConfigAt = 0;
const CHANNEL_CONFIG_CACHE_MS = 30_000;
const CHANNEL_CONFIG_FIELDS = ['delayMinMs', 'delayMaxMs', 'cooldownMs', 'maxCooldownMs'];

export const SCRAPER_CHANNEL_DEFINITIONS = {
  jj_h5: {
    transport: 'api',
    systemPrefix: 'scraper.jjH5',
    envPrefix: 'SCRAPER_JJ_H5',
    legacyKey: 'h5',
  },
  jj_pc: {
    transport: 'api',
    systemPrefix: 'scraper.jjPc',
    envPrefix: 'SCRAPER_JJ_PC',
    legacyKey: 'pc',
  },
  jj_browser: {
    transport: 'browser',
    systemPrefix: 'scraper.jjBrowser',
    envPrefix: 'SCRAPER_JJ_BROWSER',
    legacyKey: 'browser',
  },
  hz_v2: {
    transport: 'api',
    systemPrefix: 'scraper.huazhuV2',
    envPrefix: 'SCRAPER_HUAZHU_V2',
    legacyKey: 'h5',
    defaults: {
      delayMinMs: 2000,
      delayMaxMs: 4500,
      cooldownMs: 20 * 60_000,
      maxCooldownMs: 3 * 60 * 60_000,
    },
  },
  hz_legacy: {
    transport: 'api',
    systemPrefix: 'scraper.huazhuLegacy',
    envPrefix: 'SCRAPER_HUAZHU_LEGACY',
    legacyKey: 'h5',
    defaults: {
      delayMinMs: 3000,
      delayMaxMs: 6500,
      cooldownMs: 30 * 60_000,
      maxCooldownMs: 4 * 60 * 60_000,
    },
  },
  // 携程浏览器通道（登录态复用，单浏览器串行）：登录失效/风控 → 冷却 30min 避免持续打携程；
  // 店间随机延迟由调度层（T4）控制，通道层不重复加延迟
  ctrip_browser: {
    transport: 'browser',
    systemPrefix: 'scraper.ctripBrowser',
    envPrefix: 'SCRAPER_CTRIP_BROWSER',
    defaults: {
      delayMinMs: 0,
      delayMaxMs: 0,
      cooldownMs: 30 * 60_000,
      maxCooldownMs: 4 * 60 * 60_000,
    },
  },
};

export const SCRAPER_CHANNEL_KEYS = Object.freeze(Object.keys(SCRAPER_CHANNEL_DEFINITIONS));

function randBetween(min, max) {
  if (max <= min) return min;
  return min + Math.floor(Math.random() * (max - min + 1));
}

function toMs(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function buildChannelDefaultConfig(definition = {}) {
  const legacy = LEGACY_CHANNEL_DEFAULTS[definition.legacyKey] || LEGACY_CHANNEL_DEFAULTS.h5;
  return {
    delayMinMs: toMs(process.env[`${definition.envPrefix}_DELAY_MIN_MS`], definition.defaults?.delayMinMs ?? legacy.delayMinMs),
    delayMaxMs: toMs(process.env[`${definition.envPrefix}_DELAY_MAX_MS`], definition.defaults?.delayMaxMs ?? legacy.delayMaxMs),
    cooldownMs: Math.max(
      60_000,
      toMs(process.env[`${definition.envPrefix}_COOLDOWN_MS`], definition.defaults?.cooldownMs ?? legacy.cooldownMs),
    ),
    maxCooldownMs: Math.max(
      60_000,
      toMs(process.env[`${definition.envPrefix}_MAX_COOLDOWN_MS`], definition.defaults?.maxCooldownMs ?? legacy.maxCooldownMs),
    ),
  };
}

const DEFAULT_CHANNEL_CONFIG = Object.fromEntries(
  SCRAPER_CHANNEL_KEYS.map((name) => [name, buildChannelDefaultConfig(SCRAPER_CHANNEL_DEFINITIONS[name])])
);

function buildChannelConfigKeys() {
  const keys = new Set();
  for (const definition of Object.values(SCRAPER_CHANNEL_DEFINITIONS)) {
    for (const field of CHANNEL_CONFIG_FIELDS) {
      keys.add(`${definition.systemPrefix}.${field}`);
      keys.add(`scraper.${definition.legacyKey}.${field}`);
    }
  }
  return [...keys];
}

async function getChannelConfig() {
  const now = Date.now();
  if (cachedChannelConfig && now - cachedChannelConfigAt < CHANNEL_CONFIG_CACHE_MS) {
    return cachedChannelConfig;
  }

  try {
    const rows = await SystemConfig.find({ key: { $in: buildChannelConfigKeys() } }).lean();
    const map = Object.fromEntries(rows.map((x) => [String(x.key), x.value]));
    cachedChannelConfig = Object.fromEntries(
      SCRAPER_CHANNEL_KEYS.map((name) => {
        const definition = SCRAPER_CHANNEL_DEFINITIONS[name];
        const defaults = DEFAULT_CHANNEL_CONFIG[name];
        const resolved = {};
        for (const field of CHANNEL_CONFIG_FIELDS) {
          const specificKey = `${definition.systemPrefix}.${field}`;
          const legacyKey = `scraper.${definition.legacyKey}.${field}`;
          const fallbackValue = defaults[field];
          const rawValue = map[specificKey] ?? map[legacyKey];
          resolved[field] = /cooldown/i.test(field)
            ? Math.max(60_000, toMs(rawValue, fallbackValue))
            : toMs(rawValue, fallbackValue);
        }
        return [name, resolved];
      })
    );
  } catch {
    cachedChannelConfig = { ...DEFAULT_CHANNEL_CONFIG };
  }

  cachedChannelConfigAt = now;
  return cachedChannelConfig;
}

// --- 通道 cooldown 持久化 ---
// 反爬冷却截止时间跨进程重启保留,避免重启后立刻又撞上仍在冷却期的通道。
// 仅持久化 cooldownUntil(冷却截止时间戳);consecutiveFailures 重启清零是可接受的,
// 重启后给通道一次干净探测机会反而更安全。
const CHANNEL_STATE_KEY = 'scraper.channelCooldowns';

async function loadChannelCooldowns() {
  try {
    const row = await SystemConfig.findOne({ key: CHANNEL_STATE_KEY }).lean();
    const raw = row?.value;
    if (!raw || typeof raw !== 'object') return {};
    const now = Date.now();
    // 只恢复仍在冷却期内的;已过期的直接丢弃
    return Object.fromEntries(
      Object.entries(raw)
        .map(([name, until]) => [name, Number(until)])
        .filter(([, until]) => Number.isFinite(until) && until > now)
    );
  } catch {
    return {};
  }
}

async function persistChannelCooldown(name, cooldownUntil) {
  try {
    await SystemConfig.findOneAndUpdate(
      { key: CHANNEL_STATE_KEY },
      { $set: { [`value.${name}`]: Number(cooldownUntil) || 0 } },
      { upsert: true, new: true }
    );
  } catch (e) {
    logger.warn(`[${name}] 冷却状态持久化失败: ${e.message}`);
  }
}

function ensureError(message, extra = {}) {
  const err = message instanceof Error ? message : new Error(String(message || 'SCRAPE_FAILED'));
  Object.assign(err, extra);
  return err;
}

function normalizeErrorMeta(error) {
  const err = error instanceof Error ? error : new Error(String(error || 'unknown'));
  const message = String(err.message || '');
  const lower = message.toLowerCase();
  const type = String(err.type || '').toUpperCase();
  const code = String(err.code || '').toUpperCase();

  if (type === 'RATE_LIMIT' || code === 'RATE_LIMIT' || lower.includes('429') || lower.includes('rate limit')) {
    return { code: 'RATE_LIMIT', kind: 'rate_limit', retryable: false, cooldown: true };
  }
  if (type === 'AUTH' || code === 'AUTH' || lower.includes('403') || lower.includes('forbidden') || lower.includes('签名被拒')) {
    return { code: 'AUTH', kind: 'auth', retryable: false, cooldown: true };
  }
  if (code === 'API_BLOCKED' || lower.includes('api_blocked') || lower.includes('系统错误')) {
    return { code: 'API_BLOCKED', kind: 'blocked', retryable: false, cooldown: true };
  }
  if (code === 'TIMEOUT' || lower.includes('timeout')) {
    return { code: 'TIMEOUT', kind: 'timeout', retryable: true, cooldown: false };
  }
  if (lower.includes('empty_room_list')) {
    return { code: 'EMPTY_ROOM_LIST', kind: 'empty', retryable: false, cooldown: false };
  }
  if (
    code.includes('ECONN') || code.includes('ENOTFOUND') || code.includes('ETIMEDOUT') ||
    lower.includes('econn') || lower.includes('enotfound') || lower.includes('network')
  ) {
    return { code: code || 'NETWORK', kind: 'network', retryable: true, cooldown: false };
  }
  return { code: code || 'SCRAPE_FAILED', kind: 'unknown', retryable: false, cooldown: false };
}

// 重试判定专用白名单：只认请求发送前的确定性连接建立失败（DNS 解析、连接拒绝）。
// 与 normalizeErrorMeta 分工不同：后者服务通道健康/冷却分类（宽松，含 message 启发式），
// 不得用它的 retryable 决定是否重试，否则会放宽到 ECONNRESET/TIMEOUT 等阶段语义不确定的错误。
export function classifyScrapeRetryError(error) {
  let code = '';
  if (typeof error?.code === 'string' && error.code !== '') {
    code = error.code.toUpperCase();
  } else if (typeof error?.cause?.code === 'string' && error.cause.code !== '') {
    code = error.cause.code.toUpperCase();
  }
  return { code, retryableBeforeSend: code === 'ENOTFOUND' || code === 'ECONNREFUSED' };
}

// 整链可重试条件：链非空，且每个已尝试的通道都带白名单证据；
// 未尝试（channelAttempted 非 true）或冷却命中（cooldownHit 为 true）的通道一律否决整链。
export function isScrapeRetryChainEligible(failures) {
  if (!Array.isArray(failures) || failures.length === 0) return false;
  return failures.every((f) =>
    f?.channelAttempted === true &&
    f?.cooldownHit !== true &&
    f?.retryableBeforeSend === true &&
    (f?.failureCode === 'ENOTFOUND' || f?.failureCode === 'ECONNREFUSED')
  );
}

export class HotelScraper {
  constructor() {
    this._forceMode = null; // null=auto, 'api', 'browser'
    this._channelStates = Object.fromEntries(
      SCRAPER_CHANNEL_KEYS.map((name) => [name, this._makeChannelState(name)])
    );
  }

  _makeChannelState(name) {
    return {
      name,
      consecutiveFailures: 0,
      cooldownUntil: 0,
      lastSuccessAt: 0,
      lastFailureAt: 0,
      lastProbeAt: 0,
    };
  }

  async init() {
    const persisted = await loadChannelCooldowns();
    for (const [name, until] of Object.entries(persisted)) {
      if (this._channelStates[name]) {
        this._channelStates[name].cooldownUntil = until;
      }
    }
    const restored = Object.keys(persisted);
    if (restored.length) {
      logger.info(`采集引擎就绪,已恢复 ${restored.length} 个通道冷却状态: ${restored.join(', ')}`);
    } else {
      logger.info('采集引擎就绪 (反爬优先: JJ_H5/JJ_PC/JJ_BROWSER 与 HZ_V2/HZ_LEGACY 通道隔离)');
    }
  }

  async close() {
    await browserFallback.closeBrowser();
  }

  setMode(mode) {
    this._forceMode = mode;
    logger.info(`采集模式: ${mode || 'auto'}`);
  }

  _allowChannel(name) {
    const definition = SCRAPER_CHANNEL_DEFINITIONS[name];
    if (!definition) return false;
    if (this._forceMode === 'browser') return definition.transport === 'browser';
    if (this._forceMode === 'api') return definition.transport === 'api';
    return true;
  }

  _checkChannelAvailability(name) {
    const state = this._channelStates[name];
    if (!state) {
      return { ok: false, reason: `unknown_channel_${name}` };
    }
    const now = Date.now();

    if (state.cooldownUntil > now) {
      const remainSec = Math.ceil((state.cooldownUntil - now) / 1000);
      return {
        ok: false,
        reason: `${name}_cooldown_${remainSec}s`,
      };
    }

    if (state.cooldownUntil > 0 && state.consecutiveFailures > 0 && state.lastProbeAt < state.cooldownUntil) {
      state.lastProbeAt = now;
      logger.info(`[${name}] cooldown 结束，执行一次探测请求`);
      return { ok: true, probe: true };
    }

    return { ok: true, probe: false };
  }

  _markChannelSuccess(name) {
    const state = this._channelStates[name];
    if (!state) return;
    const hadCooldown = state.cooldownUntil > 0;
    state.consecutiveFailures = 0;
    state.cooldownUntil = 0;
    state.lastSuccessAt = Date.now();
    state.lastProbeAt = 0;
    if (hadCooldown) persistChannelCooldown(name, 0);
  }

  async _markChannelFailure(name, error) {
    const state = this._channelStates[name];
    if (!state) return normalizeErrorMeta(error);
    const meta = normalizeErrorMeta(error);
    // v2 修复：空房型是酒店维度问题（假 ID / 该店真无房），不是通道问题。
    // 若计入连续失败会把个别酒店的空房型放大成整条通道冷却，误伤同通道全部真实采集
    //（2026-09 华住 42.6% 成功率事故的放大器）。
    if (meta.kind === 'empty') {
      state.lastFailureAt = Date.now();
      return meta;
    }
    const channelCfg = await getChannelConfig();
    const resolved = channelCfg[name] || DEFAULT_CHANNEL_CONFIG[name] || DEFAULT_CHANNEL_CONFIG.jj_h5;
    state.consecutiveFailures += 1;
    state.lastFailureAt = Date.now();

    const shouldCooldown = meta.cooldown || state.consecutiveFailures >= 3;
    if (!shouldCooldown) return meta;

    const factor = Math.min(state.consecutiveFailures - 1, 3);
    const duration = Math.min(
      resolved.cooldownMs * Math.pow(2, Math.max(0, factor)),
      resolved.maxCooldownMs,
    );
    state.cooldownUntil = Date.now() + duration;
    persistChannelCooldown(name, state.cooldownUntil);

    logger.warn(`[${name}] 进入 cooldown ${Math.ceil(duration / 1000)}s (reason=${meta.code})`);
    return meta;
  }

  async _sleepBeforeChannel(name) {
    const channelCfg = await getChannelConfig();
    const resolved = channelCfg[name] || DEFAULT_CHANNEL_CONFIG[name] || DEFAULT_CHANNEL_CONFIG.jj_h5;
    const min = resolved.delayMinMs ?? 0;
    const max = resolved.delayMaxMs ?? 0;
    const delay = randBetween(min, max);
    if (delay > 0) await sleep(delay);
  }

  _normalizeRooms(rooms) {
    if (!Array.isArray(rooms)) return [];

    return rooms.map((r) => ({
      roomType: r.roomTypeName || r.roomType || '未知房型',
      maxRoom: r.maxRoom || 0,
      area: r.area || '',
      bedType: r.bedType ? `${r.bedType}${r.bedWidth ? ` ${r.bedWidth}` : ''}` : '',
      window: r.window || '',
      floor: r.floor || '',
      rates: (r.rates || []).map((rp) => ({
        name: rp.rateName || rp.name || '默认价',
        price: rp.sellingPrice || rp.price || 0,
        memberPrice: rp.memberPrice || 0,
        quota: rp.stock != null ? rp.stock : (rp.quota != null ? rp.quota : 0),
        breakfast: rp.breakfast > 0 ? `含${rp.breakfast}份早餐` : (rp.breakfastDetail || '无早餐'),
        activity: rp.rateCode || rp.activity || '',
      })).filter((x) => x.price > 0),
    })).filter((r) => r.rates.length > 0);
  }

  _normalizeNearby(rawData) {
    const candidates = [
      rawData?.nearby,
      rawData?.nearbyHotels,
      rawData?.aroundHotels,
      rawData?.competitors,
      rawData?.hotelsNearby,
    ].find(Array.isArray) || [];

    return candidates
      .map((x) => ({
        hotelId: x.hotelId || x.id || '',
        name: x.hotelName || x.name || '',
        minPrice: Number(x.minPrice || x.lowestPrice || x.price || 0) || null,
        distance: normalizeProviderDistanceMeters('jinjiang', x.distance || x.dis || null),
      }))
      .filter((x) => x.hotelId || x.name)
      .slice(0, 10);
  }

  _normalizeHuazhuRooms(rooms) {
    if (!Array.isArray(rooms)) return [];

    return rooms.map((room) => {
      const activities = Array.isArray(room.activities) ? room.activities : [];
      const rates = activities.map((activity) => {
        const prices = Array.isArray(activity.prices) ? activity.prices : [];
        const firstPrice = prices.find((item) => Number(item?.price || 0) > 0) || prices[0] || {};
        return {
          name: activity.name || '默认价',
          price: Number(firstPrice.price || room.lowestPrice || 0) || 0,
          memberPrice: Number(firstPrice.memberPrice || 0) || 0,
          quota: Number(activity.stock ?? firstPrice.stock ?? firstPrice.quota ?? room.stock ?? 0) || 0,
          breakfast: Number(activity.breakfastCount || 0) > 0 ? `含${activity.breakfastCount}份早餐` : '',
          activity: activity.id || activity.activityCode || '',
        };
      }).filter((item) => item.price > 0);

      if (!rates.length && Number(room.lowestPrice || 0) > 0) {
        rates.push({
          name: '默认价',
          price: Number(room.lowestPrice || 0) || 0,
          memberPrice: 0,
          quota: Number(room.stock || 0) || 0,
          breakfast: '',
          activity: '',
        });
      }

      const stockCandidates = [
        Number(room.maxRoom),
        Number(room.stock),
        ...activities.map((activity) => Number(activity?.stock)),
      ].filter((value) => Number.isFinite(value));

      return {
        roomType: room.name || room.typeRoomName || room.roomType || '未知房型',
        maxRoom: stockCandidates.length ? Math.max(...stockCandidates) : 0,
        area: room.area || '',
        bedType: [room.bed, room.bedWidth].filter(Boolean).join(' '),
        window: room.window || '',
        floor: room.floor || '',
        rates,
      };
    }).filter((room) => room.rates.length > 0);
  }

  _normalizeHuazhuNearby(rows = [], cityCode = '', currentHotelId = '') {
    if (!Array.isArray(rows)) return [];

    return rows
      .map((row) => {
        const providerHotelId = String(row.hotelId || row.id || '').trim();
        const hotelId = buildStoredHotelId('huazhu', providerHotelId);
        return {
          hotelId,
          providerId: 'huazhu',
          providerHotelId,
          cityCode: String(row.cityId || row.cityCode || cityCode || '').trim(),
          name: row.hotelName || row.name || '',
          minPrice: Number(row.lowPrice || row.lowestPrice || row.price || 0) || null,
          distance: huazhuApi.parseHuazhuDistanceMeters(row.distanceText || row.distance || ''),
        };
      })
      .filter((row) => row.hotelId && row.hotelId !== currentHotelId)
      .slice(0, 10);
  }

  _normalizeHotelData(rawData, source) {
    return {
      hotelId: rawData.id || rawData.hotelId,
      hotelName: rawData.name || rawData.hotelName,
      totalRoom: rawData.totalRoom || 0,
      address: rawData.address || '',
      openDate: rawData.openDate || '',
      decorationDate: rawData.decorationDate || '',
      brandCode: rawData.brandCode || '',
      cityCode: rawData.cityCode || '',
      lat: rawData.latitude || rawData.lat || null,
      lng: rawData.longitude || rawData.lng || null,
      source,
      rooms: this._normalizeRooms(rawData.rooms),
      nearby: this._normalizeNearby(rawData),
    };
  }

  _normalizeHuazhuHotelData(rawData, providerCtx, source = 'huazhu') {
    return {
      hotelId: providerCtx.hotelId,
      providerId: 'huazhu',
      providerHotelId: providerCtx.providerHotelId,
      hotelName: rawData.hotelName || rawData.name || '',
      roomCount: rawData.roomCount || rawData.totalRoom || rawData.rooms?.length || null,
      renovationTime: rawData.renovationTime || rawData.decorationDate || rawData.decorateTime || '',
      address: rawData.address || '',
      brandCode: rawData.brandCode || rawData.brandNo || '',
      cityCode: rawData.cityCode || '',
      lat: rawData.latitude || rawData.lat || null,
      lng: rawData.longitude || rawData.lng || null,
      source,
      rooms: this._normalizeHuazhuRooms(rawData.rooms),
      nearby: this._normalizeHuazhuNearby(rawData.nearby, rawData.cityCode || '', providerCtx.hotelId),
    };
  }

  async _fetchViaH5(hotel, checkInDate, checkOutDate) {
    const hotelId = typeof hotel === 'string' ? hotel : (hotel.id || hotel.hotelId);
    const hasMeta = typeof hotel === 'object' && hotel && hotel.brandCode && hotel.cityCode;

    let detail = null;
    if (hasMeta) {
      detail = {
        id: hotelId,
        name: hotel.name || hotel.hotelName || '',
        hotelName: hotel.name || hotel.hotelName || '',
        address: hotel.address || '',
        brandCode: hotel.brandCode || '',
        cityCode: hotel.cityCode || '',
        cityName: hotel.city || hotel.cityName || '',
        latitude: hotel.lat ?? null,
        longitude: hotel.lng ?? null,
        totalRoom: hotel.roomCount || 0,
        decorationDate: hotel.renovationTime || '',
      };
    } else {
      detail = await h5Api.getHotelDetail(hotelId);
    }

    const roomRates = await h5Api.getRoomRates(hotelId, checkInDate, checkOutDate, detail);
    return this._normalizeHotelData({
      ...(detail || {}),
      id: detail?.id || hotelId,
      name: detail?.name || detail?.hotelName || '',
      rooms: roomRates,
    }, 'h5');
  }

  async _fetchViaPc(hotel, checkInDate, checkOutDate) {
    const hotelId = typeof hotel === 'string' ? hotel : (hotel.id || hotel.hotelId);
    const hasMeta = typeof hotel === 'object' && hotel && hotel.brandCode;

    let detail = null;
    if (hasMeta) {
      detail = {
        id: hotelId,
        name: hotel.name || hotel.hotelName || '',
        hotelName: hotel.name || hotel.hotelName || '',
        address: hotel.address || '',
        brandCode: hotel.brandCode || '',
        cityCode: hotel.cityCode || '',
        cityName: hotel.city || hotel.cityName || '',
        latitude: hotel.lat ?? null,
        longitude: hotel.lng ?? null,
        totalRoom: hotel.roomCount || 0,
        decorationDate: hotel.renovationTime || '',
      };
    } else {
      detail = await pcApi.getHotelDetail(hotelId);
    }

    const roomRates = await pcApi.getRoomRates(hotelId, checkInDate, checkOutDate, {
      brandCode: detail?.brandCode || hotel?.brandCode || '',
    });

    return this._normalizeHotelData({
      ...(detail || {}),
      id: detail?.id || hotelId,
      name: detail?.name || detail?.hotelName || '',
      rooms: roomRates,
    }, 'pc');
  }

  // 携程：CloakBrowser + 登录态复用采集（lib/ctrip-browser.mjs）。
  // 失败码透传：CTRIP_LOGIN_WALL（登录墙/会话失效，不重试，触发失效通知+自动重绑）/
  // CTRIP_NO_SESSION（该用户从未绑定，不重试）/ TIMEOUT / NOT_FOUND / EMPTY_ROOM_LIST。
  // options.userId（T4 采集原则）：哪个用户绑定该酒店，就用哪个用户的登录态采集。
  async _fetchViaCtrip(providerCtx, checkInDate, checkOutDate, options = {}) {
    if (!providerCtx.providerHotelId) {
      throw ensureError('missing_provider_hotel_id', { code: 'INVALID_HOTEL_ID' });
    }
    // per-user 登录态解析（services 层，动态 import 防循环依赖；CLI 无 DB 时快返回系统 profile）
    const userId = String(options.userId ?? '').trim();
    let profileDir = '';
    if (userId) {
      const { resolveCtripProfileDirForUser } = await import('../services/ctripSessionService.mjs');
      const resolved = await resolveCtripProfileDirForUser(userId);
      if (resolved.code) {
        // fail-fast：会话不可用/未绑定，不起浏览器，直接抛（scraper 层不重试，队列层触发重绑流程）
        throw ensureError(resolved.reason || resolved.code, {
          code: resolved.code,
          channelUsed: 'ctrip_browser',
          cooldownHit: resolved.code === 'CTRIP_LOGIN_WALL',
        });
      }
      profileDir = String(resolved.profileDir || '');
    }
    const { scrapeCtripHotel } = await import('./ctrip-browser.mjs');
    const res = await scrapeCtripHotel({
      providerHotelId: providerCtx.providerHotelId,
      checkIn: checkInDate,
      checkOut: checkOutDate,
      ...(profileDir ? { profileDir } : {}),
    });
    if (!res.ok) {
      throw ensureError(res.error || 'ctrip_scrape_failed', {
        code: res.code || 'SCRAPE_FAILED',
        channelUsed: 'ctrip_browser',
        cooldownHit: res.code === 'CTRIP_LOGIN_WALL',
      });
    }
    if (!Array.isArray(res.rooms) || res.rooms.length === 0) {
      throw ensureError('empty_room_list:ctrip_browser', { code: 'EMPTY_ROOM_LIST', channelUsed: 'ctrip_browser' });
    }
    return {
      hotelId: providerCtx.hotelId,
      providerId: 'ctrip',
      providerHotelId: providerCtx.providerHotelId,
      hotelName: res.hotelName || '',
      source: 'ctrip_browser',
      rooms: res.rooms,
      // ②-b 详情坐标并入统一 data：persistSuccessfulScrape 回写 MonitorList.lat/lng（仅响应携带时）
      ...(res.lat != null ? { lat: Number(res.lat) } : {}),
      ...(res.lng != null ? { lng: Number(res.lng) } : {}),
    };
  }

  async _fetchViaHuazhu(hotel, checkInDate, checkOutDate, options = {}) {
    const providerCtx = normalizeProviderContext(hotel);
    if (!providerCtx.providerHotelId) {
      throw ensureError('missing_provider_hotel_id', { code: 'INVALID_HOTEL_ID' });
    }

    const {
      roomInfoPath = huazhuApi.HUAZHU_ROOM_INFO_PATHS?.[0],
      routeUsed = 'HUAZHU_V2',
      sharedContext = null,
    } = options;

    const basicInfo = sharedContext?.basicInfo || await huazhuApi.getHotelBasicInfo(providerCtx.providerHotelId, checkInDate, checkOutDate);
    if (sharedContext && !sharedContext.basicInfo) {
      sharedContext.basicInfo = basicInfo;
    }

    const roomInfo = await huazhuApi.getRoomInfoByPath(providerCtx.providerHotelId, checkInDate, checkOutDate, roomInfoPath);
    if (!Array.isArray(roomInfo.rooms) || !roomInfo.rooms.length) {
      throw ensureError(`empty_room_list:${String(routeUsed || roomInfo.routeUsed || 'huazhu').toLowerCase()}`, { code: 'EMPTY_ROOM_LIST' });
    }

    let recommendHotels = sharedContext?.recommendHotels;
    if (!recommendHotels) {
      recommendHotels = await huazhuApi.getRecommendHotels(
        providerCtx.providerHotelId,
        basicInfo?.cityId || basicInfo?.cityCode || hotel?.cityCode || ''
      ).catch(() => []);
      if (sharedContext) {
        sharedContext.recommendHotels = recommendHotels;
      }
    }

    const normalized = this._normalizeHuazhuHotelData({
      ...(basicInfo || {}),
      hotelName: basicInfo?.hotelName || hotel?.name || hotel?.hotelName || '',
      rooms: roomInfo.rooms,
      nearby: recommendHotels,
    }, providerCtx, 'huazhu');

    return {
      ...normalized,
      _huazhuRouteUsed: routeUsed || roomInfo.routeUsed || 'HUAZHU',
      _huazhuRoomInfoPath: roomInfo.path || '',
    };
  }

  async _fetchViaUrl(hotel, checkInDate, checkOutDate) {
    const baseUrl = hotel.rateUrl || hotel.detailUrl;
    if (!baseUrl) {
      throw ensureError('missing_detail_url', { code: 'MISSING_DETAIL_URL' });
    }

    if (typeof browserFallback.getHotelRoomRatesByUrl !== 'function') {
      throw ensureError('browser_fallback_unavailable', { code: 'BROWSER_UNAVAILABLE' });
    }

    const url = withStayDates(baseUrl, hotel.id || hotel.hotelId, checkInDate, checkOutDate);
    logger.info(`[URL] 采集 ${hotel.name}: ${url}`);

    const data = await browserFallback.getHotelRoomRatesByUrl(url);
    if (!data || data.error) {
      throw ensureError(data?.error || 'url_fetch_failed', { code: 'URL_FETCH_FAILED' });
    }

    return this._normalizeHotelData(data, 'url');
  }

  async _fetchViaBrowser(hotelId, checkInDate, checkOutDate) {
    if (typeof browserFallback.getHotelRoomRates !== 'function') {
      throw ensureError('browser_fallback_unavailable', { code: 'BROWSER_UNAVAILABLE' });
    }

    const data = await browserFallback.getHotelRoomRates(hotelId, checkInDate, checkOutDate);
    if (!data || data.error) {
      throw ensureError(data?.error || 'browser_failed', { code: 'BROWSER_FAILED' });
    }

    return this._normalizeHotelData(data, 'browser');
  }

  async _tryChannel(name, task) {
    if (!this._allowChannel(name)) {
      throw ensureError(`${name}_disabled_by_mode`, { code: 'CHANNEL_DISABLED', channelUsed: name, channelChain: [name], failureCode: 'CHANNEL_DISABLED', retryableBeforeSend: false, channelAttempted: false });
    }

    const gate = this._checkChannelAvailability(name);
    if (!gate.ok) {
      throw ensureError(gate.reason, { code: 'CHANNEL_COOLDOWN', channelUsed: name, channelChain: [name], cooldownHit: true, failureCode: 'CHANNEL_COOLDOWN', retryableBeforeSend: false, channelAttempted: false });
    }

    await this._sleepBeforeChannel(name);

    try {
      const data = await task();
      this._markChannelSuccess(name);
      return data;
    } catch (error) {
      // T4：会话类错误是「用户维度」问题（登录失效/未绑定），不计通道健康——
      // 一人失效累计 3 次会把整条 ctrip 通道冻 30min，误伤其他已登录用户的采集
      const sessionCode = String(error?.code || '').toUpperCase();
      const isSessionError = sessionCode === 'CTRIP_LOGIN_WALL' || sessionCode === 'CTRIP_NO_SESSION';
      if (!isSessionError) {
        await this._markChannelFailure(name, error);
      }
      const err = ensureError(error, {
        channelUsed: error?.channelUsed || name,
        channelChain: [...new Set([...(error?.channelChain || []), name])],
        cooldownHit: error?.cooldownHit === true,
      });
      const classified = classifyScrapeRetryError(err);
      err.failureCode = classified.code;
      err.retryableBeforeSend = classified.retryableBeforeSend;
      err.channelAttempted = true;
      throw err;
    }
  }

  async fetchHotelData(hotel, checkInDate, checkOutDate) {
    const providerCtx = normalizeProviderContext(typeof hotel === 'string' ? { hotelId: hotel } : hotel);
    const hotelId = providerCtx.hotelId || (typeof hotel === 'string' ? hotel : (hotel.id || hotel.hotelId));
    const stageErrors = [];
    const stageFailures = [];
    const stageChain = [];
    let hadCooldown = false;
    const allowPcFallback = this._forceMode === 'api' || hotel?.allowPcFallback === true;

    if (providerCtx.providerId === 'ctrip') {
      const attachTrace = (data, channelUsed) => ({
        ...data,
        _channelUsed: String(channelUsed || data?.source || '').toUpperCase(),
        _channelChain: [...new Set([...stageChain, String(channelUsed || data?.source || '').toUpperCase()])],
        _cooldownHit: hadCooldown,
      });

      try {
        const data = await this._tryChannel('ctrip_browser', () =>
          this._fetchViaCtrip(providerCtx, checkInDate, checkOutDate, {
            userId: typeof hotel === 'object' && hotel ? String(hotel.userId ?? '') : '',
          })
        );
        return attachTrace(data, 'CTRIP');
      } catch (e) {
        stageErrors.push(`CTRIP_BROWSER:${e.message}`);
        stageChain.push('CTRIP');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'ctrip_browser',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
        logger.warn(`[CTRIP] 采集 ${hotelId} 失败: ${e.message}`);
        // 会话类错误码透传（T4）：队列层据此触发「通知失效 + 自动重绑」，不淹没在 SCRAPE_CHAIN_FAILED 里
        const authCode = String(e?.code || '').toUpperCase();
        throw ensureError(`SCRAPE_CHAIN_FAILED | CTRIP_BROWSER:${e.message}`, {
          code: 'SCRAPE_CHAIN_FAILED',
          channelChain: [...new Set(stageChain)],
          stageFailures,
          cooldownHit: hadCooldown,
          authCode: authCode === 'CTRIP_LOGIN_WALL' || authCode === 'CTRIP_NO_SESSION' ? authCode : '',
        });
      }
    }

    if (providerCtx.providerId === 'huazhu') {
      const attachTrace = (data, channelUsed) => ({
        ...data,
        _channelUsed: String(channelUsed || data?.source || '').toUpperCase(),
        _channelChain: [...new Set([...stageChain, String(channelUsed || data?.source || '').toUpperCase()])],
        _cooldownHit: hadCooldown,
      });
      const hotelPayload = typeof hotel === 'object' && hotel ? { ...hotel, ...providerCtx } : { ...providerCtx };
      const sharedContext = {};

      try {
        const data = await this._tryChannel('hz_v2', () => this._fetchViaHuazhu(hotelPayload, checkInDate, checkOutDate, {
          roomInfoPath: huazhuApi.HUAZHU_ROOM_INFO_PATHS?.[0],
          routeUsed: 'HUAZHU_V2',
          sharedContext,
        }));
        return attachTrace(data, data?._huazhuRouteUsed || 'HUAZHU');
      } catch (e) {
        stageErrors.push(`API_HUAZHU_V2:${e.message}`);
        stageChain.push('HUAZHU_V2');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'hz_v2',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
        logger.warn(`[HUAZHU_V2] 采集 ${hotelId} 失败: ${e.message}`);
      }

      try {
        const data = await this._tryChannel('hz_legacy', () => this._fetchViaHuazhu(hotelPayload, checkInDate, checkOutDate, {
          roomInfoPath: huazhuApi.HUAZHU_ROOM_INFO_PATHS?.[1],
          routeUsed: 'HUAZHU_LEGACY',
          sharedContext,
        }));
        return attachTrace(data, data?._huazhuRouteUsed || 'HUAZHU_LEGACY');
      } catch (e) {
        stageErrors.push(`API_HUAZHU_LEGACY:${e.message}`);
        stageChain.push('HUAZHU_LEGACY');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'hz_legacy',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
        logger.warn(`[HUAZHU_LEGACY] 采集 ${hotelId} 失败: ${e.message}`);
      }

      const chain = stageErrors.join(' | ') || 'NO_CHANNEL_AVAILABLE';
      throw ensureError(`SCRAPE_CHAIN_FAILED | ${chain}`, {
        code: 'SCRAPE_CHAIN_FAILED',
        channelChain: [...new Set(stageChain)],
        stageFailures,
        cooldownHit: hadCooldown || stageErrors.some((x) => String(x).includes('_cooldown_')),
      });
    }

    const attachTrace = (data, channelUsed) => ({
      ...data,
      _channelUsed: String(channelUsed || data?.source || '').toUpperCase(),
      _channelChain: [...new Set([...stageChain, String(channelUsed || data?.source || '').toUpperCase()])],
      _cooldownHit: hadCooldown,
    });

    if (this._forceMode !== 'browser') {
      try {
        const data = await this._tryChannel('jj_h5', () => this._fetchViaH5(hotel, checkInDate, checkOutDate));
        return attachTrace(data, 'JJ_H5');
      } catch (e) {
        stageErrors.push(`API_H5:${e.message}`);
        stageChain.push('H5');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'jj_h5',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
        logger.warn(`[H5] 采集 ${hotelId} 失败: ${e.message}`);
      }
    }

    if (this._forceMode !== 'api' && typeof hotel === 'object' && (hotel.detailUrl || hotel.rateUrl)) {
      logger.info(`[浏览器兜底] detailUrl 采集 ${hotelId}`);
      try {
        const data = await this._tryChannel('jj_browser', () => this._fetchViaUrl(hotel, checkInDate, checkOutDate));
        return attachTrace(data, 'JJ_URL_BROWSER');
      } catch (e) {
        stageErrors.push(`URL_BROWSER:${e.message}`);
        stageChain.push('URL_BROWSER');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'jj_browser',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
      }
    }

    if (allowPcFallback && this._forceMode !== 'browser') {
      try {
        const data = await this._tryChannel('jj_pc', () => this._fetchViaPc(hotel, checkInDate, checkOutDate));
        return attachTrace(data, 'JJ_PC');
      } catch (e) {
        stageErrors.push(`API_PC:${e.message}`);
        stageChain.push('PC');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'jj_pc',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
        logger.warn(`[PC] 采集 ${hotelId} 失败: ${e.message}`);
      }
    }

    if (this._forceMode !== 'api') {
      logger.info(`[浏览器兜底] hotelId 采集 ${hotelId}`);
      try {
        const data = await this._tryChannel('jj_browser', () => this._fetchViaBrowser(hotelId, checkInDate, checkOutDate));
        return attachTrace(data, 'JJ_BROWSER');
      } catch (e) {
        stageErrors.push(`BROWSER:${e.message}`);
        stageChain.push('BROWSER');
        stageFailures.push({
          channelUsed: e?.channelUsed || 'jj_browser',
          channelAttempted: e?.channelAttempted === true,
          failureCode: e?.failureCode || '',
          retryableBeforeSend: e?.retryableBeforeSend === true,
          cooldownHit: e?.cooldownHit === true,
        });
        hadCooldown = hadCooldown || e?.cooldownHit === true;
      }
    }

    const chain = stageErrors.join(' | ') || 'NO_CHANNEL_AVAILABLE';
    throw ensureError(`SCRAPE_CHAIN_FAILED | ${chain}`, {
      code: 'SCRAPE_CHAIN_FAILED',
      channelChain: [...new Set(stageChain)],
      stageFailures,
      cooldownHit: hadCooldown || stageErrors.some((x) => String(x).includes('_cooldown_')),
    });
  }

  _shouldRetryScrape(error) {
    const code = String(error?.code || '').toUpperCase();
    if (code === 'SCRAPE_CHAIN_FAILED') {
      return Array.isArray(error?.stageFailures) ? isScrapeRetryChainEligible(error.stageFailures) : false;
    }
    return classifyScrapeRetryError(error).retryableBeforeSend;
  }

  async fetchWithRetry(hotel, checkInDate, checkOutDate, maxRetries = 2) {
    // H1 华住冷却短路（2026-11-05）：主备通道全在冷却 → 直接快速失败，
    // 不进 fetchHotelData/retryWithBackoff（省通道延迟 2-4.5s + stageErrors 组装 + 空转）。
    // 上层 job 记 failed 后由下轮调度再试；单通道冷却时不短路（让链路自然降级到 legacy）。
    if (String(normalizeProviderContext(hotel).providerId) === 'huazhu') {
      const hzGates = [
        this._checkChannelAvailability('hz_v2'),
        this._checkChannelAvailability('hz_legacy'),
      ];
      if (!hzGates.some((g) => g.ok)) {
        logger.warn(`[${hotel?.name || 'huazhu'}] 双通道冷却中，短路快速失败（不进通道尝试）`);
        const err = ensureError(`huazhu_all_channels_cooldown: ${hzGates.map((g) => g.reason).join(' | ')}`, {
          code: 'CHANNEL_COOLDOWN',
          channelUsed: 'hz_v2+hz_legacy',
          channelChain: ['HUAZHU_V2', 'HUAZHU_LEGACY'],
          cooldownHit: true,
          failureCode: 'CHANNEL_COOLDOWN',
          retryableBeforeSend: false,
          channelAttempted: false,
        });
        throw err;
      }
    }
    try {
      const data = await retryWithBackoff(
        async () => {
          const result = await this.fetchHotelData(hotel, checkInDate, checkOutDate);

          if (result?.error) {
            throw ensureError(result.error, {
              code: 'SCRAPE_FAILED',
              channelUsed: result?._channelUsed || '',
              channelChain: Array.isArray(result?._channelChain) ? result._channelChain : [],
              cooldownHit: result?._cooldownHit === true,
            });
          }
          if (!result?.rooms || result.rooms.length === 0) {
            throw ensureError(`empty_room_list:${result?.source || 'unknown'}`, {
              code: 'EMPTY_ROOM_LIST',
              channelUsed: result?._channelUsed || String(result?.source || '').toUpperCase(),
              channelChain: Array.isArray(result?._channelChain) ? result._channelChain : [],
              cooldownHit: result?._cooldownHit === true,
            });
          }

          return result;
        },
        {
          maxRetries,
          baseDelay: 2000,
          maxDelay: 12_000,
          shouldRetry: (error) => this._shouldRetryScrape(error),
          taskName: `[${hotel.name}]`,
        },
      );

      logger.success(`[${hotel.name}] 采集成功: ${data.rooms.length} 种房型 (${data.source})`);
      return { ok: true, data };
    } catch (error) {
      logger.error(`[${hotel.name}] 采集失败: ${error.message}`);
      return {
        ok: false,
        error: error.message,
        meta: {
          channelUsed: error?.channelUsed || '',
          channelChain: Array.isArray(error?.channelChain) ? error.channelChain : [],
          cooldownHit: error?.cooldownHit === true,
          // 会话类错误码透传（T4）：预检 fail-fast 时错误不经过链包装，此处是唯一出口
          authCode:
            error?.authCode
            || (['CTRIP_LOGIN_WALL', 'CTRIP_NO_SESSION'].includes(String(error?.code || '').toUpperCase())
              ? String(error.code).toUpperCase()
              : ''),
        },
      };
    }
  }

  async _fetchViaBrowserConcurrent(hotels, checkInDate, checkOutDate, concurrency = 1) {
    const results = [];
    const executing = new Set();
    const maxRetries = Math.min(1, Number(config.SCRAPER?.maxRetries || 1));

    for (const hotel of hotels) {
      const task = (async () => {
        const result = await this.fetchWithRetry(hotel, checkInDate, checkOutDate, maxRetries);
        if (!result.ok) logger.warn(`[${hotel.name}] 采集失败`);
        return { hotel, ...result };
      })();

      executing.add(task);
      results.push(task);
      task.finally(() => executing.delete(task));

      if (executing.size >= concurrency) {
        await Promise.race(executing);
      }
    }

    return Promise.all(results);
  }

  async fetchMultiHotels(hotels, checkInDate, checkOutDate) {
    const maxRetries = Math.min(1, Number(config.SCRAPER?.maxRetries || 1));
    const results = [];

    for (const hotel of hotels) {
      const result = await this.fetchWithRetry(hotel, checkInDate, checkOutDate, maxRetries);
      if (!result.ok) logger.warn(`[${hotel.name}] 采集失败`);
      results.push({ hotel, ...result });
    }

    return results;
  }
}

export default HotelScraper;
