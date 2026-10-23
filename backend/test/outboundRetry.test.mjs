// 出站可靠性：告警/日报发送失败的重试队列 + 死信。
//
// 现状问题（2026-10-17 审查）：
//   pushSingleSupplement 失败只 console.warn('[alert] 单聊告警发送失败或用户未配对')——
//   分不清「发送失败」与「用户未配对」，也不知道是谁、哪家店、什么错误；且无重试，
//   一次网络抖动/飞书限流就永久丢一条告警。用户问「我没收到告警」时无法证明发没发。
//
// 设计取舍：
//   - 只重试「真实发送失败」，配置缺失（未配对/无 webhook）不重试——重试也送不出去，只会刷日志
//   - 同 key 不重复入队（防同一告警被多条链路重复投递）
//   - 超过上限进死信并点名（用户/门店/错误），不再无限重试
//   - 内存态即可：进程重启丢队列可接受（告警本身已入库，可重放）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  scheduleOutboundRetry,
  runDueRetries,
  getOutboundStats,
  resetOutboundForTest,
  shouldRetryResult,
} from '../src/services/outboundRetry.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('出站重试队列：失败自动重试，最终失败进死信', () => {
  it('首次失败入队，退避到期后重试并成功送达', async () => {
    resetOutboundForTest();
    let calls = 0;
    const result = scheduleOutboundRetry({
      key: 'alert:u1:h1',
      context: { userId: 'u1', hotelName: '喜鹊倾城' },
      send: async () => {
        calls++;
        return calls >= 2 ? { ok: true } : { ok: false, error: '网络抖动' };
      },
      delaysMs: [1000, 2000],
    });
    assert.equal(result.queued, true);
    assert.equal(getOutboundStats().pending, 1);

    // 未到期不重试
    const early = await runDueRetries(Date.now());
    assert.equal(early.attempted, 0, '未到退避时间不应重试');

    // 到期后第 1 次重试失败（calls=1 → 失败）
    const first = await runDueRetries(Date.now() + 2000);
    assert.equal(first.failed, 1);
    assert.equal(getOutboundStats().pending, 1, '未达上限应继续排队');

    // 第 2 次重试成功
    const due = await runDueRetries(Date.now() + 5000);
    assert.equal(due.delivered, 1);
    assert.equal(calls, 2);
    assert.equal(getOutboundStats().pending, 0);
    assert.equal(getOutboundStats().delivered, 1);
  });

  it('达到最大次数后进死信，不再无限重试', async () => {
    resetOutboundForTest();
    scheduleOutboundRetry({
      key: 'alert:u2:h1',
      context: { userId: 'u2', hotelName: '汉庭', ruleName: '价格暴跌' },
      send: async () => ({ ok: false, error: '飞书接口 400' }),
      maxAttempts: 2,
      delaysMs: [1000, 1000],
    });
    // 第 1 次重试
    await runDueRetries(Date.now() + 2000);
    // 第 2 次重试（达上限）
    await runDueRetries(Date.now() + 4000);
    const stats = getOutboundStats();
    assert.equal(stats.pending, 0, '死信后不应继续排队');
    assert.equal(stats.deadLetters.length, 1);
    assert.equal(stats.deadLetters[0].key, 'alert:u2:h1');
    assert.match(stats.deadLetters[0].lastError, /飞书接口 400/);
    assert.equal(stats.deadLetters[0].context.hotelName, '汉庭', '死信要保留上下文便于排障');
  });

  it('同 key 重复入队被合并（防同一告警重复投递）', () => {
    resetOutboundForTest();
    const send = async () => ({ ok: false, error: 'x' });
    assert.equal(scheduleOutboundRetry({ key: 'dup', send }).queued, true);
    assert.equal(scheduleOutboundRetry({ key: 'dup', send }).queued, false);
    assert.equal(getOutboundStats().pending, 1);
  });

  it('配置缺失类结果不应入队（未配对/无 webhook 重试也送不出去）', () => {
    resetOutboundForTest();
    // 调用方用 shouldRetryResult 判定：skipped 不重试，真实失败才重试
    assert.equal(shouldRetryResult({ success: false, skipped: 'no_private_identity' }), false);
    assert.equal(shouldRetryResult({ success: false, error: '网络失败' }), true);
    assert.equal(shouldRetryResult({ success: true }), false);
    assert.equal(shouldRetryResult(null), false, '无结果不重试');
  });
});

describe('出站重试接线（防只写模块不接线）', () => {
  it('告警推送失败会排入重试队列', () => {
    const src = readSrc('../src/services/alertService.mjs');
    assert.match(src, /scheduleOutboundRetry|outboundRetry/, '告警推送失败应接入重试队列');
  });

  it('worker 在应用启动时拉起', () => {
    const app = readSrc('../src/app.mjs');
    assert.match(app, /startOutboundRetryWorker/, '启动时应拉起重试 worker');
  });
});
