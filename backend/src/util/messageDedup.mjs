// src/util/messageDedup.mjs
// 入站消息幂等去重：平台重投递时只处理一次。
//
// 为什么需要：
//   飞书/企微的事件推送在网络抖动、ACK 超时后会重投递同一 message_id。
//   无去重时用户会收到重复回复（同一句指令回两遍），群绑定口令甚至可能被二次消费。
//
// 设计取舍：
//   - 内存 Map + TTL 即可（单实例约束下无需 Redis；进程重启丢失去重状态可接受，
//     因为重投递窗口远小于重启周期）
//   - 无消息 ID 时一律放行：宁可重复一次，也不能因缺 ID 误杀真实消息
//   - 惰性清理：每次写入顺带清理过期项，避免后台定时器常驻

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 分钟，覆盖平台重投递窗口
const MAX_ENTRIES = 5000; // 防御性上限，异常流量下不无限增长

/** @type {Map<string, number>} key -> 过期时间戳 */
const seen = new Map();

/**
 * 判断该消息是否应当处理（首次返回 true，重复返回 false）。
 * @param {string|null|undefined} key 去重键，建议 `${platform}:${messageId}`
 * @param {number} [ttlMs] 去重窗口，默认 5 分钟；传 0 表示不保留（永远放行）
 * @returns {boolean} true=应处理，false=重复消息应丢弃
 */
export function shouldProcessMessage(key, ttlMs = DEFAULT_TTL_MS) {
  // 缺 ID 放行：不能因为平台没给 ID 就把真实消息吃掉
  if (!key || typeof key !== 'string') return true;

  const now = Date.now();
  const expireAt = seen.get(key);
  if (expireAt !== undefined && now < expireAt) return false; // 命中未过期记录 → 重复

  // TTL<=0 时不登记（永远放行），避免误杀
  if (ttlMs > 0) {
    if (seen.size >= MAX_ENTRIES) sweep(now);
    seen.set(key, now + ttlMs);
  } else {
    seen.delete(key);
  }
  return true;
}

/** 清理已过期记录 */
function sweep(now = Date.now()) {
  for (const [key, expireAt] of seen) {
    if (now >= expireAt) seen.delete(key);
  }
  // 极端情况下（大量未过期项）仍超限，直接清空——去重状态可丢，内存不可失控
  if (seen.size >= MAX_ENTRIES) seen.clear();
}

/** 测试钩子：清空去重状态 */
export function resetMessageDedupForTest() {
  seen.clear();
}

/** 可观测：当前去重表规模（排障/健康检查用） */
export function getMessageDedupSize() {
  return seen.size;
}
