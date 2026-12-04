// backend/test/tmpdir.test.mjs
// 临时目录防护（2026-10-28 采集全挂故障根治）：
// PM2 进程继承了已被清理的 TMPDIR → Playwright mkdtemp ENOENT → 浏览器起不来。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isUsableDir, ensureUsableTmpdir } from '../src/util/tmpdir.mjs';

describe('isUsableDir', () => {
  it('存在的可写目录 → true', () => {
    assert.equal(isUsableDir('/tmp'), true);
  });

  it('不存在的目录 → false（核心场景：/tmp/.ctx-mode-xxx 已被清理）', () => {
    assert.equal(isUsableDir('/tmp/definitely-not-exist-ctx-mode-pfG9wb'), false);
  });

  it('文件而非目录 → false', () => {
    const f = path.join(os.tmpdir(), `tmpdir-probe-${Date.now()}.txt`);
    fs.writeFileSync(f, 'x');
    try {
      assert.equal(isUsableDir(f), false);
    } finally {
      fs.unlinkSync(f);
    }
  });

  it('空值/null → false', () => {
    assert.equal(isUsableDir(''), false);
    assert.equal(isUsableDir(null), false);
    assert.equal(isUsableDir(undefined), false);
  });
});

describe('ensureUsableTmpdir', () => {
  it('TMPDIR 指向已删除目录 → 回退到可用目录并标记 changed', () => {
    const env = { TMPDIR: '/tmp/.ctx-mode-deleted-xyz' };
    const r = ensureUsableTmpdir(env);
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(r.previous, '/tmp/.ctx-mode-deleted-xyz');
    assert.equal(env.TMPDIR, r.dir, 'env.TMPDIR 须被改写');
    assert.equal(isUsableDir(env.TMPDIR), true, '改写后的目录必须真实可用');
    assert.equal(env.TMP, r.dir, 'TMP 须同步');
    assert.equal(env.TEMP, r.dir, 'TEMP 须同步');
  });

  it('TMPDIR 已可用 → 保持不变（changed=false）', () => {
    const env = { TMPDIR: '/tmp' };
    const r = ensureUsableTmpdir(env);
    assert.equal(r.ok, true);
    assert.equal(r.changed, false);
    assert.equal(r.dir, '/tmp');
    assert.equal(env.TMPDIR, '/tmp');
  });

  it('TMPDIR 未设置 → 收敛到系统临时目录', () => {
    const env = {};
    const r = ensureUsableTmpdir(env);
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(isUsableDir(env.TMPDIR), true);
  });

  it('只设了 TMP 没设 TMPDIR → 仍能收敛', () => {
    const env = { TMP: '/tmp' };
    const r = ensureUsableTmpdir(env);
    assert.equal(r.ok, true);
    assert.equal(isUsableDir(env.TMPDIR), true);
  });

  it('默认作用于 process.env（生产调用形态）', () => {
    const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
    try {
      process.env.TMPDIR = '/tmp/.ctx-mode-pfG9wb'; // 复刻事故现场
      const r = ensureUsableTmpdir();
      assert.equal(r.ok, true);
      assert.equal(isUsableDir(process.env.TMPDIR), true);
    } finally {
      if (saved.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved.TMPDIR;
      if (saved.TMP === undefined) delete process.env.TMP; else process.env.TMP = saved.TMP;
      if (saved.TEMP === undefined) delete process.env.TEMP; else process.env.TEMP = saved.TEMP;
    }
  });
});

describe('接入契约：进程启动与浏览器 launch 前均须防护', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

  it('backend 与 aibot 入口均引入防护（副作用模块）', () => {
    assert.match(read('../src/app.mjs'), /tmpdirGuard|ensureUsableTmpdir/, 'backend 入口须防护');
    assert.match(read('../src/aibot/start.mjs'), /tmpdirGuard|ensureUsableTmpdir/, 'aibot 入口须防护');
  });

  it('携程浏览器 launch 前再兜底一次（防 PM2 --update-env 二次污染）', () => {
    const browserSrc = read('../src/lib/ctrip-browser.mjs');
    const sessionSrc = read('../src/lib/ctrip-session.mjs');
    assert.match(browserSrc, /ensureUsableTmpdir/, 'ctrip-browser launch 前须防护');
    assert.match(sessionSrc, /ensureUsableTmpdir/, 'ctrip-session launch 前须防护');
  });
});
