// src/util/tmpdir.mjs
// 临时目录健壮性防护（2026-10-28 故障根治）。
//
// 背景：本机曾出现 PM2 进程继承 `TMPDIR=/tmp/.ctx-mode-xxxx`（工具链产生的临时目录，
// 用完即删）。Playwright/CloakBrowser 启动浏览器时会在 TMPDIR 下 mkdtemp 建
// `playwright-artifacts-*`，目录不存在 → 直接抛
//   ENOENT: no such file or directory, mkdtemp '/tmp/.ctx-mode-xxx/playwright-artifacts-yyy'
// → 所有携程采集失败，且被误报为"采集失败/风控"，实际连浏览器都没起来。
//
// 策略：在进程启动早期和每次 launch 前，校验 TMPDIR 的"存在 + 是目录 + 可写"，
// 不可用则逐级回退到 os.tmpdir() / /tmp，最终必要时自建目录。

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** 目录是否存在、是目录、且可写 */
export function isUsableDir(dir) {
  const p = String(dir || '').trim();
  if (!p) return false;
  try {
    if (!fs.statSync(p).isDirectory()) return false;
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * 确保 process.env 里的 TMPDIR/TMP/TEMP 指向一个真实可用的目录。
 * @param {NodeJS.ProcessEnv} env 目标环境对象（测试可注入）
 * @returns {{ ok: boolean, dir: string, previous: string, changed: boolean, created: boolean }}
 */
export function ensureUsableTmpdir(env = process.env) {
  const previous = String(env.TMPDIR || env.TMP || env.TEMP || '').trim();
  if (isUsableDir(previous)) {
    // 已可用：保持不动（但补齐 TMP/TEMP 一致性，部分库读 TMP）
    env.TMPDIR = previous;
    env.TMP = previous;
    env.TEMP = previous;
    return { ok: true, dir: previous, previous, changed: false, created: false };
  }

  const candidates = [os.tmpdir(), '/tmp', '/var/tmp', process.cwd()];
  for (const c of candidates) {
    if (isUsableDir(c)) {
      env.TMPDIR = c;
      env.TMP = c;
      env.TEMP = c;
      return { ok: true, dir: c, previous, changed: true, created: false };
    }
  }

  // 全部不可用：尝试在 /tmp 下自建（极端情况兜底）
  try {
    const made = fs.mkdtempSync(path.join('/tmp', 'hotelradar-tmp-'));
    env.TMPDIR = made;
    env.TMP = made;
    env.TEMP = made;
    return { ok: true, dir: made, previous, changed: true, created: true };
  } catch {
    return { ok: false, dir: '', previous, changed: false, created: false };
  }
}
