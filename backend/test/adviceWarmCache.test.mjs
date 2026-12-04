// backend/test/adviceWarmCache.test.mjs
// TDD：首屏缓存未命中时后台预热 AI 建议
//
// 背景（2026-10-31 实测）：主引擎换成重推理模型后单次生成 60~150 秒。
// 若首屏同步等待，用户必然白屏；若首屏只返回规则版，用户看到的就是「AI 变笨」。
// 解法：首屏 200ms 返回规则版 + 后台 fire-and-forget 把真 AI 建议写进缓存，
// 下次访问（TTL 10 分钟内）即读到真 AI 版本 —— 慢引擎不再伤害用户体验。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const monitorSrc = readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8');

describe('首屏 AI 建议后台预热', () => {
  it('monitor.mjs 提供 warmRangeAdviceCache 后台预热函数', () => {
    assert.match(
      monitorSrc,
      /async function warmRangeAdviceCache\s*\(/,
      '需要独立的预热函数，避免把长耗时逻辑塞进首屏主链路'
    );
  });

  it('预热必须在 45 天历史下构建全量信号（否则 AI 拿不到六步决策依据）', () => {
    const fnStart = monitorSrc.indexOf('async function warmRangeAdviceCache');
    const fnBody = monitorSrc.slice(fnStart, fnStart + 3000);
    assert.match(fnBody, /buildAdviceSignalsBundle/, '预热必须补齐全量信号');
  });

  it('首屏 detail 路由在缓存未命中时触发预热，且绝不 await（保证 200ms 秒开）', () => {
    const block = monitorSrc.slice(
      monitorSrc.indexOf("router.get('/detail/:hotelId'"),
      monitorSrc.indexOf("router.post('/detail/:hotelId/live-advice'")
    );
    assert.match(block, /warmRangeAdviceCache\s*\(/, '缓存未命中时应触发后台预热');
    assert.doesNotMatch(
      block,
      /await\s+warmRangeAdviceCache\s*\(/,
      '预热绝不能 await —— 一旦同步等待，首屏又会退回到几十秒白屏'
    );
  });

  it('预热失败不得影响用户响应（错误被吞掉，只记日志）', () => {
    const fnStart = monitorSrc.indexOf('async function warmRangeAdviceCache');
    const fnBody = monitorSrc.slice(fnStart, fnStart + 3000);
    assert.match(fnBody, /catch/, '预热必须有 try/catch 兜底');
  });
});

describe('预热用放宽的总时限', () => {
  it('后台预热传入比默认更长的 deadlineMs（否则慢引擎永远被截断、缓存永远热不起来）', () => {
    const fnStart = monitorSrc.indexOf('async function warmRangeAdviceCache');
    const fnBody = monitorSrc.slice(fnStart, fnStart + 3000);
    const m = fnBody.match(/deadlineMs:\s*(\d+)/);
    assert.ok(m, '预热应显式传入 deadlineMs');
    assert.ok(Number(m[1]) >= 300000, `预热时限应明显长于实时默认值（网关排队实测可达 222s），实际 ${m && m[1]}`);
  });
});
