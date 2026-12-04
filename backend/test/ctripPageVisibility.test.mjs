// backend/test/ctripPageVisibility.test.mjs
// 携程采集「房态接口不触发」根因修复（2026-10-28 实测确认）：
//   browser.newPage() 创建的页面默认在后台（visibilityState 非 visible），
//   Chromium 对后台标签页节流定时器/懒加载 → getHotelRoomListInland 永不发出
//   → 生产表现为「房态接口 35s 内未返回」。
// 同一 profile 下对比实验：pages[0] 命中 1 次 426KB；newPage 无 bringToFront 命中 0 次；
//   newPage + bringToFront 命中 1 次 426KB。
// 附带：后台节流也可能导致登录页二维码 canvas 不渲染（历史问题）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const browserSrc = readFileSync(new URL('../src/lib/ctrip-browser.mjs', import.meta.url), 'utf8');
const sessionSrc = readFileSync(new URL('../src/lib/ctrip-session.mjs', import.meta.url), 'utf8');

describe('携程浏览器：页面必须前置可见（防后台节流）', () => {
  it('启动参数含禁用后台节流的三件套', () => {
    // 参数单一配置源在 ctrip-session.mjs（ctrip-browser.mjs 通过 import 复用）
    const argsSource = sessionSrc;
    assert.match(argsSource, /--disable-background-timer-throttling/, '须禁用后台定时器节流');
    assert.match(argsSource, /--disable-backgrounding-occluded-windows/, '须禁用遮挡窗口降级');
    assert.match(argsSource, /--disable-renderer-backgrounding/, '须禁用渲染进程后台化');
    assert.match(browserSrc, /buildLaunchArgs/, 'ctrip-browser 须复用同一份参数构建器');
  });

  it('采集页创建后必须 bringToFront', () => {
    // 采集路径：newPage 后立刻前置
    const scrapeBlock = browserSrc.slice(browserSrc.indexOf('async function _scrapeOnce'), browserSrc.indexOf('async function _scrapeOnce') + 2500);
    assert.match(scrapeBlock, /newPage\(\)/, '应仍使用 newPage');
    assert.match(scrapeBlock, /bringToFront/, 'newPage 后必须 bringToFront（否则接口不触发）');
  });

  it('登录流程页也须 bringToFront（二维码 canvas 渲染依赖可见性）', () => {
    const flowBlock = sessionSrc.slice(sessionSrc.indexOf('export async function runCtripLoginFlow'), sessionSrc.indexOf('export async function runCtripLoginFlow') + 3000);
    assert.match(flowBlock, /bringToFront/, '登录页必须前置，否则二维码 canvas 可能不渲染');
  });

  it('搜索页同样前置（懒加载联想候选依赖可见）', () => {
    const searchIdx = browserSrc.indexOf('async function _searchOnce');
    if (searchIdx === -1) return; // 结构变化时跳过
    const block = browserSrc.slice(searchIdx, searchIdx + 2500);
    if (!/newPage\(\)/.test(block)) return;
    assert.match(block, /bringToFront/, '搜索页 newPage 后须 bringToFront');
  });
});
