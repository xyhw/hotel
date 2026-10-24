// P1-d 失败退避：只放慢、绝不加快
// 设计依据：docs/superpowers/specs/2026-10-23-competitor-ctrip-observability-design.md ①-3
// - 仅白名单瞬时错误码计数退避；CTRIP_LOGIN_WALL/CTRIP_NO_SESSION 由入队会话门暂停（P1-e），不计退避
// - nextEligibleAt = now + 复访间隔(4h) × 2^(n-1)，封顶 24h
// - 调度门仅约束 source=scheduler 入队；manual/monitor_add 用户显式操作永不受限
import MonitorList from '../models/MonitorList.mjs';

export const BACKOFF_BASE_MS = 4 * 60 * 60 * 1000; // 4h 复访间隔
export const BACKOFF_MAX_MS = 24 * 60 * 60 * 1000; // 封顶 24h

// 可退避的瞬时错误码白名单（设计拍板集合）
export const RETRYABLE_ERROR_CODES = new Set([
  'TIMEOUT',
  'NETWORK',
  'RATE_LIMIT',
  'UPSTREAM_5XX',
  'EMPTY_ROOM_LIST',
  'API_BLOCKED',
]);

// 会话墙错误码：不计退避、不重试，由入队会话门暂停直至重绑
export const SESSION_WALL_ERROR_CODES = new Set([
  'CTRIP_LOGIN_WALL',
  'CTRIP_NO_SESSION',
]);

export function isRetriableErrorCode(code) {
  return RETRYABLE_ERROR_CODES.has(String(code || '').toUpperCase());
}

export function isSessionWallErrorCode(code) {
  return SESSION_WALL_ERROR_CODES.has(String(code || '').toUpperCase());
}

export function computeBackoffMs(consecutiveFailures) {
  const n = Math.floor(Number(consecutiveFailures));
  if (!Number.isFinite(n) || n < 1) return 0;
  return Math.min(BACKOFF_BASE_MS * 2 ** (n - 1), BACKOFF_MAX_MS);
}

/**
 * 调度门判定：该酒店当前是否处于退避期（仅 scheduler 源调用方使用）
 */
export function isBackedOff(hotelRow, now = Date.now()) {
  const ts = hotelRow?.scrapeNextEligibleAt ? new Date(hotelRow.scrapeNextEligibleAt).getTime() : 0;
  return ts > now;
}

/**
 * 主采失败回调：白名单码 → failures++ 并推后 nextEligibleAt；其余（含会话墙）不动
 * @returns {Promise<{failures: number, nextEligibleAt: Date}|null>} null = 未命中/无行
 */
export async function recordScrapeFailureBackoff({ userId, hotelId, errorCode, model = MonitorList, now = Date.now() }) {
  if (!userId || !hotelId) return null;
  if (!isRetriableErrorCode(errorCode)) return null;

  const row = await model.findOne({ userId, hotelId });
  if (!row) return null;

  const failures = Number(row.scrapeConsecutiveFailures || 0) + 1;
  row.scrapeConsecutiveFailures = failures;
  row.scrapeNextEligibleAt = new Date(now + computeBackoffMs(failures));
  await row.save();
  return { failures, nextEligibleAt: row.scrapeNextEligibleAt };
}

/**
 * 主采成功回调：清零退避（行已干净则跳过写库）
 * @returns {Promise<boolean|null>} true=已重置；null=无需重置/无行
 */
export async function resetScrapeBackoff({ userId, hotelId, model = MonitorList }) {
  if (!userId || !hotelId) return null;

  const row = await model.findOne({ userId, hotelId });
  if (!row) return null;
  if (!Number(row.scrapeConsecutiveFailures || 0) && !row.scrapeNextEligibleAt) return null;

  row.scrapeConsecutiveFailures = 0;
  row.scrapeNextEligibleAt = null;
  await row.save();
  return true;
}
