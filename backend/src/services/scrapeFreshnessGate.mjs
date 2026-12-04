// src/services/scrapeFreshnessGate.mjs
// 统一采集快照门（2026-11-07 用户拍板）
//
// 设计前提：主采与竞采本质都是「拿该门店的价格快照」，数据与用户无关。
// 因此去重键是 hotelId（不看 userId）——库里已有相近时间点的数据就直接复用，
// 一份快照服务所有订阅者，不再重复发起网络请求。
//
// 实测依据（接线前 24h）：竞采 1487 次抓取 → 唯一竞对店仅 27 家（55x 重复，
// 单店最高 294 次/天）；主采多用户店存在跨轮碰撞。
//
// 手动采集（source=manual/monitor_add）由调用方绕过本门，用户显式操作必须真采。
import SystemConfig from '../models/SystemConfig.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';

export const FRESHNESS_WINDOW_CONFIG_KEY = 'scrape.freshnessWindowMin';
// 默认 10 分钟（2026-11-07 用户拍板：「10 分钟之内已经有这个门店的数据，就下个窗口再采」）。
// 10min 足够消除同轮/相邻轮的重复，又保留日内价格变化的观测粒度。
export const FRESHNESS_WINDOW_DEFAULT_MIN = 10;

/**
 * 读取新鲜度窗口（分钟）。后台可调，非法值回退默认。
 * @returns {Promise<number>}
 */
export async function getFreshnessWindowMin() {
  try {
    const row = await SystemConfig.findOne({ key: FRESHNESS_WINDOW_CONFIG_KEY }).lean();
    const n = Number(row?.value);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  } catch { /* 读配置失败按默认值，不影响采集 */ }
  return FRESHNESS_WINDOW_DEFAULT_MIN;
}

/**
 * 查该门店在窗口内是否有可复用的采集快照（任意用户）。
 * @param {string} hotelId 门店 ID（如 huazhu:9026115）
 * @param {{ windowMin?: number, now?: number }} [options]
 * @returns {Promise<object|null>} ScrapeRecord lean 文档
 */
export async function findFreshSnapshot(hotelId, options = {}) {
  const id = String(hotelId || '').trim();
  if (!id) return null;
  const windowMin = Number.isFinite(Number(options.windowMin))
    ? Math.max(0, Number(options.windowMin))
    : FRESHNESS_WINDOW_DEFAULT_MIN;
  if (windowMin <= 0) return null; // 0 = 关闭新鲜度复用
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const since = new Date(now - windowMin * 60 * 1000);

  try {
    // 任意用户的记录均可复用（数据与用户无关）；要求有有效价格才算可用快照。
    // 上界 $lte: now 不可省——无上界时会命中「未来时间」记录，污染窗口判断并复用到未来数据
    //（2026-11-07 生产实测：模拟 14:10 查询返回 15:30 的记录）。
    const rec = await ScrapeRecord.findOne({
      hotelId: id,
      scrapedAt: { $gte: since, $lte: new Date(now) },
      minPrice: { $gt: 0 },
    }).sort({ scrapedAt: -1 }).lean();
    return rec || null;
  } catch {
    return null; // 查询故障退化为正常抓取，绝不阻断采集
  }
}

/**
 * 把库里的 ScrapeRecord 还原成采集器 data 形态（persistSuccessfulScrape 可直接消费）。
 * @param {object} record ScrapeRecord lean 文档
 * @returns {object} data
 */
export function recordToScrapeData(record = {}, options = {}) {
  // 服务时间可放在记录上（调度入参形态）或 options 里（显式调用形态）
  const servedRaw = options.servedAt ?? record.servedAt;
  const servedAt = servedRaw instanceof Date
    ? servedRaw
    : new Date(Number.isFinite(Number(servedRaw)) || servedRaw ? new Date(servedRaw).getTime() : Date.now());
  return {
    rooms: Array.isArray(record.rooms) ? record.rooms : [],
    futurePrices: Array.isArray(record.futurePrices) ? record.futurePrices : [],
    nearby: Array.isArray(record.nearby) ? record.nearby : [],
    hotelName: record.hotelName || '',
    address: record.address || '',
    lat: record.lat ?? null,
    lng: record.lng ?? null,
    roomCount: record.hotelMeta?.roomCount ?? null,
    renovationTime: record.hotelMeta?.renovationTime || '',
    source: 'freshness-gate',
    reusedFrom: record._id || record.scrapedAt || null,
    // 真实抓取时间：复用不得改写，页面据此展示「实际采集时间」
    reusedScrapedAt: record.scrapedAt || null,
    // 本次服务时间：调度器用它推进用户间隔，避免同一份快照被反复入队
    reusedServedAt: servedAt,
  };
}

export default { getFreshnessWindowMin, findFreshSnapshot, recordToScrapeData, FRESHNESS_WINDOW_DEFAULT_MIN };