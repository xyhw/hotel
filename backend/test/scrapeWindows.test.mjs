// 采集停采窗口守护（2026-11-08 用户拍板）
//
// 商业依据：酒店下午退房（约 14 点），房态退房后才更新；上午房态/价格近乎冻结。
// 实测（6 天 3299 次抓取）：8-12 点消耗 19% 采集量，只捕捉 4% 价格变化 + 8% 房态变化。
// 方案：保留夜间停采（02-06），新增上午停采窗口（默认 08:00-11:59，DB 可调）。
// 07:31 早间轮照常（供 08:00 日报），12:00 恢复正常节奏；手动采集不走此门。
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';

// 纯函数：isInScrapePause(hour, windows) —— hour 为 0-23 本地小时
// windows: [{ start, end }]，支持跨零点（start > end，如 22→6）；start === end 视为禁用
import { isInScrapePause } from '../src/utils/scrapeWindows.mjs';

describe('停采窗口纯函数 isInScrapePause', () => {
  it('夜间窗口 02-06：2/3/4/5 点暂停，6 点起恢复', () => {
    const w = [{ start: 2, end: 6 }];
    assert.equal(isInScrapePause(2, w), true);
    assert.equal(isInScrapePause(3, w), true);
    assert.equal(isInScrapePause(5, w), true);
    assert.equal(isInScrapePause(6, w), false, 'end 为开区间，6 点恢复');
    assert.equal(isInScrapePause(1, w), false);
  });

  it('上午窗口 08-12：8/9/10/11 点暂停，12 点恢复', () => {
    const w = [{ start: 8, end: 12 }];
    assert.equal(isInScrapePause(8, w), true);
    assert.equal(isInScrapePause(11, w), true);
    assert.equal(isInScrapePause(12, w), false, '12 点恢复采集，接住退房后第一波房态更新');
    assert.equal(isInScrapePause(7, w), false);
  });

  it('双窗口（夜间 + 上午）同时生效', () => {
    const w = [{ start: 2, end: 6 }, { start: 8, end: 12 }];
    assert.equal(isInScrapePause(3, w), true);
    assert.equal(isInScrapePause(9, w), true);
    assert.equal(isInScrapePause(6, w), false);
    assert.equal(isInScrapePause(7, w), false, '07:31 早间轮不被上午窗口拦截');
    assert.equal(isInScrapePause(12, w), false);
    assert.equal(isInScrapePause(14, w), false);
  });

  it('跨零点窗口（如 22-06）', () => {
    const w = [{ start: 22, end: 6 }];
    assert.equal(isInScrapePause(23, w), true);
    assert.equal(isInScrapePause(2, w), true);
    assert.equal(isInScrapePause(5, w), true);
    assert.equal(isInScrapePause(6, w), false);
    assert.equal(isInScrapePause(21, w), false);
  });

  it('start === end 视为窗口禁用；空窗口恒不暂停', () => {
    assert.equal(isInScrapePause(3, [{ start: 2, end: 2 }]), false, '相同值=禁用');
    assert.equal(isInScrapePause(9, [{ start: 8, end: 8 }]), false);
    assert.equal(isInScrapePause(9, []), false);
    assert.equal(isInScrapePause(9, null), false);
  });

  it('非法 hour 安全处理', () => {
    const w = [{ start: 2, end: 6 }];
    assert.equal(isInScrapePause(NaN, w), false);
    assert.equal(isInScrapePause(24, w), false);
    assert.equal(isInScrapePause(-1, w), false);
  });
});

after(async () => { /* 纯函数无资源 */ });