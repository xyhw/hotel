// P1 观测基线：纯函数统计口径，输入为有界 ScrapeJob 样本（进程内计算，不打满库）
// 设计依据：docs/superpowers/specs/2026-10-23-competitor-ctrip-observability-design.md ①

const HOTEL_DAILY_REQUEST_QUOTA = 500;

function percentile(sortedValues, fraction) {
  if (!sortedValues.length) return null;
  const index = Math.max(0, Math.ceil(sortedValues.length * fraction) - 1);
  return sortedValues[index];
}

function localDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 纯采集耗时 p50/p95（scrapeDurationMs 优先，旧数据回退 durationMs；只统计成功任务）
 */
export function calculateScrapeLatencyStats(jobs = []) {
  const durations = (jobs || [])
    .filter((job) => job?.status === 'success')
    .map((job) => Number(job.scrapeDurationMs ?? job.durationMs))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);

  return {
    count: durations.length,
    p50Ms: percentile(durations, 0.5),
    p95Ms: percentile(durations, 0.95),
  };
}

/**
 * 每酒店日请求数峰值（本地日分桶，对照日配额 500）
 * topHotels 取各酒店在窗口内单日最大请求数，按峰值降序
 */
export function calculateHotelDailyRequestStats(jobs = [], limit = 10) {
  const counts = new Map();
  for (const job of jobs || []) {
    const hotelId = String(job?.hotelId || '').trim();
    const queuedAt = job?.queuedAt ? new Date(job.queuedAt) : null;
    if (!hotelId || !queuedAt || Number.isNaN(queuedAt.getTime())) continue;

    const key = `${hotelId}\u0000${localDayKey(queuedAt)}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  const requestsByHotel = new Map();
  for (const [key, requests] of counts) {
    const hotelId = key.slice(0, key.indexOf('\u0000'));
    requestsByHotel.set(hotelId, Math.max(requestsByHotel.get(hotelId) || 0, requests));
  }

  const topHotels = [...requestsByHotel.entries()]
    .map(([hotelId, requests]) => ({ hotelId, requests }))
    .sort((a, b) => b.requests - a.requests || a.hotelId.localeCompare(b.hotelId))
    .slice(0, Math.max(0, Number(limit) || 0));

  return {
    hotelCount: requestsByHotel.size,
    maxRequestsPerHotelPerDay: topHotels[0]?.requests || 0,
    dailyQuota: HOTEL_DAILY_REQUEST_QUOTA,
    topHotels,
  };
}

/**
 * 按 provider/jobType 的成功率（ORPHANED 僵尸任务不计真实失败）
 */
export function calculateProviderJobTypeStats(jobs = []) {
  const map = new Map();
  for (const job of jobs || []) {
    const providerId = String(job?.providerId || '').trim() || 'unknown';
    const jobType = String(job?.jobType || '').trim() || 'unknown';
    const key = `${providerId}\u0000${jobType}`;
    if (!map.has(key)) map.set(key, { providerId, jobType, total: 0, success: 0, failed: 0, orphaned: 0 });
    const row = map.get(key);
    row.total += 1;
    if (job?.status === 'success') row.success += 1;
    else if (job?.status === 'failed') {
      if (String(job?.errorCode || '') === 'ORPHANED') row.orphaned += 1;
      else row.failed += 1;
    }
  }

  return [...map.values()]
    .map((row) => {
      const attempts = row.success + row.failed;
      return {
        ...row,
        successRate: attempts > 0 ? Math.round((row.success / attempts) * 1000) / 10 : null,
      };
    })
    .sort((a, b) => b.total - a.total
      || a.providerId.localeCompare(b.providerId)
      || a.jobType.localeCompare(b.jobType));
}

/**
 * 窗口内失败任务的 errorCode 分布（含 ORPHANED，供观测）
 */
export function calculateWindowErrorCodeStats(jobs = [], limit = 10) {
  const counts = new Map();
  for (const job of jobs || []) {
    if (job?.status !== 'failed') continue;
    const code = String(job?.errorCode || '').trim() || 'UNKNOWN';
    counts.set(code, (counts.get(code) || 0) + 1);
  }

  return [...counts.entries()]
    .map(([errorCode, count]) => ({ errorCode, count }))
    .sort((a, b) => b.count - a.count || a.errorCode.localeCompare(b.errorCode))
    .slice(0, Math.max(0, Number(limit) || 0));
}

/**
 * 窗口内失败 TOP 酒店（ORPHANED 不计，避免重启回收污染排行）
 */
export function calculateTopFailingHotels(jobs = [], limit = 10) {
  const map = new Map();
  for (const job of jobs || []) {
    if (job?.status !== 'failed') continue;
    if (String(job?.errorCode || '') === 'ORPHANED') continue;
    const hotelId = String(job?.hotelId || '').trim();
    if (!hotelId) continue;
    if (!map.has(hotelId)) map.set(hotelId, { hotelId, hotelName: String(job?.hotelName || ''), failed: 0 });
    map.get(hotelId).failed += 1;
  }

  return [...map.values()]
    .sort((a, b) => b.failed - a.failed || a.hotelId.localeCompare(b.hotelId))
    .slice(0, Math.max(0, Number(limit) || 0));
}
