// src/util/tmpdirGuard.mjs
// 副作用模块：进程启动早期立刻校验并修正临时目录。
// 用法：在两个进程入口的最前面 import 本模块（ESM 按书写顺序求值，确保早于浏览器相关代码）。
//
// 事故背景（2026-10-28）：PM2 进程继承 TMPDIR=/tmp/.ctx-mode-xxx（已删除），
// Playwright mkdtemp 直接 ENOENT，全部携程采集失败且被误判为"风控/采集失败"。

import { ensureUsableTmpdir } from './tmpdir.mjs';

const result = ensureUsableTmpdir();

if (!result.ok) {
  console.error('[tmpdir] ❌ 找不到任何可用临时目录，浏览器类功能将不可用');
} else if (result.changed) {
  console.error(
    `[tmpdir] ⚠️ 临时目录不可用（原值: ${result.previous || '(空)'}），已回退到 ${result.dir}`,
  );
}

export default result;
