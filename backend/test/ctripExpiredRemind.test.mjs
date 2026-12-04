// 携程失效超期提醒守护（2026-11-05 方案 A：堵死「调度门静默黑洞」）
//
// 背景（root cause 见 2026-11-05 排查）：
//   P1-e 调度门（会话非 active 跳过入队）把「采集探出登录墙 → 通知」的触发链一并挡死，
//   expired 状态成永久黑洞：用户只在第一次失效时收到过通知（10-27），之后再无人提醒。
// 修复：调度门跳过时检查 session.lastNotifyAt——距上次失效通知超过
//   CTRIP_REMIND_INTERVAL_MS（默认 7 天）→ 重新触发 handleCtripLoginExpired
//   （其内部 30min 防轰炸窗口仍有效，不会重复打扰）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  shouldRemindCtripExpired,
  CTRIP_REMIND_INTERVAL_MS,
} from '../src/services/scheduler.mjs';

describe('shouldRemindCtripExpired（携程失效超期提醒判定）', () => {
  const NOW = Date.parse('2026-11-05T12:00:00Z');
  const DAY = 24 * 3600 * 1000;

  it('距上次通知超过 7 天 → 提醒', () => {
    const row = { status: 'expired', lastNotifyAt: new Date(NOW - 8 * DAY) };
    assert.equal(shouldRemindCtripExpired(row, NOW), true);
  });

  it('距上次通知不足 7 天 → 静默', () => {
    const row = { status: 'expired', lastNotifyAt: new Date(NOW - 2 * DAY) };
    assert.equal(shouldRemindCtripExpired(row, NOW), false);
  });

  it('从未通知过（lastNotifyAt 空）且失效已超 7 天 → 提醒', () => {
    const row = { status: 'expired', lastNotifyAt: null, updatedAt: new Date(NOW - 9 * DAY) };
    assert.equal(shouldRemindCtripExpired(row, NOW), true);
  });

  it('rebinding 状态 → 不提醒（重绑流程进行中，二维码可能刚推）', () => {
    const row = { status: 'rebinding', lastNotifyAt: new Date(NOW - 8 * DAY) };
    assert.equal(shouldRemindCtripExpired(row, NOW), false);
  });

  it('active 状态 → 不提醒（正常采集）', () => {
    const row = { status: 'active', lastNotifyAt: new Date(NOW - 8 * DAY) };
    assert.equal(shouldRemindCtripExpired(row, NOW), false);
  });

  it('缺 row → 不提醒', () => {
    assert.equal(shouldRemindCtripExpired(null, NOW), false);
  });

  it('提醒间隔常量为 7 天', () => {
    assert.equal(CTRIP_REMIND_INTERVAL_MS, 7 * 24 * 3600 * 1000);
  });
});
