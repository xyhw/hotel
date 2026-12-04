// src/utils/scrapeWindows.mjs
// 采集停采窗口（2026-11-08 用户拍板：增加上午停采窗口）
//
// 商业依据：酒店下午退房（约 14 点），房态退房后才更新，上午房态/价格近乎冻结。
// 实测（门生效前 6 天 3299 次抓取回放）：8-12 点消耗 19% 采集量，
// 仅捕捉 4% 价格变化 + 8% 房态变化；房态变化 12 时起回升（17→21→18），
// 因此上午窗口默认 08:00-11:59，12:00 恢复以接住退房后第一波更新。
//
// 窗口全部 SystemConfig 可调（后台改配置即时生效）：
//   scrape_window_start / scrape_window_end   夜间窗口（默认 2 / 6）
//   scrape_window2_start / scrape_window2_end 上午窗口（默认 8 / 12）
// start === end 视为该窗口禁用；手动采集不走此门（仅拦截 scheduler 常规轮）。

/**
 * 纯函数：给定本地小时与窗口列表，判断是否处于停采窗口。
 * @param {number} hour 0-23 本地小时
 * @param {Array<{start:number,end:number}>|null} windows
 * @returns {boolean}
 */
export function isInScrapePause(hour, windows) {
  const h = Number(hour);
  if (!Number.isInteger(h) || h < 0 || h > 23) return false; // 非法小时不暂停（放行更安全）
  if (!Array.isArray(windows)) return false;
  for (const w of windows) {
    const start = Number(w?.start);
    const end = Number(w?.end);
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    if (start === end) continue; // 禁用该窗口
    if (start < end) {
      if (h >= start && h < end) return true; // 常规窗口，end 开区间
    } else {
      if (h >= start || h < end) return true; // 跨零点窗口（如 22→6）
    }
  }
  return false;
}

/** 默认窗口（SystemConfig 缺失时兜底） */
export const SCRAPE_WINDOW_DEFAULTS = [
  { startKey: 'scrape_window_start', endKey: 'scrape_window_end', start: 2, end: 6 },
  { startKey: 'scrape_window2_start', endKey: 'scrape_window2_end', start: 8, end: 12 },
];

export default { isInScrapePause, SCRAPE_WINDOW_DEFAULTS };