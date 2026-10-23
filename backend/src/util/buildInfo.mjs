// src/util/buildInfo.mjs
// 版本可见性：让「进程跑的是哪版代码」一眼可见。
//
// 为什么需要（2026-10-17 真实事故）：
//   aibot daemon 从 10-12 起持续运行，磁盘代码 10-15 已改，进程 5 天没重启。
//   排障时只能靠比对文件 mtime 与 PM2 启动时间「推理」出结论——没有任何信号主动提示。
//   现在启动时打印版本、/health 暴露版本，并自动判定「进程是否落后于磁盘代码」。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url))); // backend/src
const SCAN_EXT = /\.(mjs|js|json)$/;
const SKIP_DIRS = new Set(['node_modules', '.git', 'public', 'dist', 'test', 'data']);

// 进程启动时刻（模块首次加载即视为进程启动时间）
const PROCESS_STARTED_AT = new Date();

function gitRev() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: SRC_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
  } catch {
    return 'unknown';
  }
}

/** 扫描 src 目录下源码的最新修改时间（浅层递归，忽略构建产物与依赖） */
function latestSourceMtime(dir = SRC_DIR, depth = 0) {
  if (depth > 4) return 0;
  let latest = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return latest;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        latest = Math.max(latest, latestSourceMtime(full, depth + 1));
      } else if (SCAN_EXT.test(entry.name)) {
        latest = Math.max(latest, fs.statSync(full).mtimeMs);
      }
    } catch {
      // 悬空链接/权限问题跳过，不因扫描失败影响服务
    }
  }
  return latest;
}

/**
 * 构建版本信息。
 * @returns {Promise<{rev: string, diskLatestMtime: string, processStartedAt: string, stale: boolean, staleFiles: number}>}
 */
export async function getBuildInfo() {
  const diskMs = latestSourceMtime();
  const startedMs = PROCESS_STARTED_AT.getTime();
  return {
    rev: gitRev(),
    diskLatestMtime: diskMs ? new Date(diskMs).toISOString() : 'unknown',
    processStartedAt: PROCESS_STARTED_AT.toISOString(),
    // 磁盘代码比进程启动还新 → 进程跑的是旧代码（需重启）
    stale: diskMs > startedMs,
  };
}

/** 启动时打印一行版本日志，便于与部署记录对照 */
export async function logBuildInfo(label = 'backend') {
  const info = await getBuildInfo();
  const line = `[build] ${label} 版本 ${info.rev} · 进程启动 ${info.processStartedAt}`;
  if (info.stale) {
    console.warn(`${line} · ❌ 磁盘代码更新于 ${info.diskLatestMtime}（晚于进程启动）——请重启进程以免跑旧代码`);
  } else {
    console.log(`${line} · 代码与进程一致`);
  }
  return info;
}
