// backend/test/ctripFingerprint.test.mjs
// 携程登录态反爬加固（2026-10-28）：指纹种子化 + 拟人化。
// 业界共识（BotBrowser/ManyFaces/亿牛云会话一致性实战）：
//   风控关联的是「账号 × 指纹 × Cookie」三元组；同账号指纹跨启动漂移是最大嫌疑信号。
// CloakBrowser 原生支持：
//   args: ['--fingerprint=<seed>']  固定种子 → 跨启动设备身份一致（README troubleshooting）
//   humanize: true + humanPreset    拟人鼠标/键盘/滚动
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

import { fingerprintSeedForUser } from '../src/lib/ctrip-session.mjs';

const sessionSrc = readFileSync(new URL('../src/lib/ctrip-session.mjs', import.meta.url), 'utf8');
const browserSrc = readFileSync(new URL('../src/lib/ctrip-browser.mjs', import.meta.url), 'utf8');

describe('fingerprintSeedForUser：每用户稳定且互异的指纹种子', () => {
  it('同 userId 永远派生同一种子（跨启动一致）', () => {
    const a = fingerprintSeedForUser('6ad893dfb803acfc2dcb2e7a');
    const b = fingerprintSeedForUser('6ad893dfb803acfc2dcb2e7a');
    assert.equal(a, b, '同用户两次派生必须相同');
  });

  it('不同 userId 种子互异', () => {
    const u1 = fingerprintSeedForUser('6ad893dfb803acfc2dcb2e7a');
    const u2 = fingerprintSeedForUser('69c7b5806a0c0fc214ce8bff');
    assert.notEqual(u1, u2, '不同用户种子必须不同（账号间指纹隔离）');
  });

  it('空/非法 userId → 系统固定种子（非随机，保证系统 profile 指纹也恒定）', () => {
    const s1 = fingerprintSeedForUser('');
    const s2 = fingerprintSeedForUser('');
    assert.equal(s1, s2, '系统 profile 种子必须恒定');
    assert.equal(s1, fingerprintSeedForUser(null), 'null 与空串应同源');
    assert.equal(typeof s1, 'number', '种子须为数字（--fingerprint=<n>）');
    assert.ok(s1 > 0, '种子须为正数');
  });

  it('种子数值范围合法（Chrome --fingerprint 接受正整数）', () => {
    for (const uid of ['', 'u1', '6ad893dfb803acfc2dcb2e7a', '非常长的'.repeat(10)]) {
      const s = fingerprintSeedForUser(uid);
      assert.ok(Number.isInteger(s) && s > 0 && s <= 0xffffffff, `种子越界: ${s}`);
    }
  });
});

describe('接入契约：所有 launch 点带指纹种子', () => {
  it('ctrip-session 三个 launch 点均通过统一构建器取 args', () => {
    // 统一构建器：一处派生（种子+防节流+网络修复），三处复用
    assert.match(sessionSrc, /buildLaunchArgs|fingerprintSeedForUser/, '须有统一 args 构建器或种子函数');
    const callCount = (sessionSrc.match(/buildLaunchArgs\(/g) || []).length;
    assert.ok(callCount >= 3, `ctrip-session 三个 launch 点应复用 buildLaunchArgs，实际 ${callCount}`);
  });

  it('ctrip-browser getBrowser 按用户派生种子', () => {
    assert.match(browserSrc, /buildLaunchArgs|fingerprintSeedForUser/, 'getBrowser 须带指纹种子');
  });

  it('登录流程启用 humanize 拟人行为', () => {
    const flowBlock = sessionSrc.slice(
      sessionSrc.indexOf('export async function runCtripLoginFlow'),
      sessionSrc.indexOf('export async function runCtripLoginFlow') + 3500,
    );
    assert.match(flowBlock, /humanize:\s*true/, '登录流程须 humanize（拟人行为降低风控评分）');
  });
});

describe('纯函数回归：种子派生与 crypto 语义一致', () => {
  it('与手算 sha256 一致（防止未来误改派生算法导致全体指纹漂移）', () => {
    const manual = crypto
      .createHash('sha256')
      .update('ctrip-fp:u1')
      .digest()
      .readUInt32BE(0);
    assert.equal(fingerprintSeedForUser('u1'), manual, '派生算法被改动须同步评估登录态影响');
  });
});
