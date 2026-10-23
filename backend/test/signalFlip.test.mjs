// 信号翻转主动推送（2026-10-19）：
// 建议原本是被动查询（用户发「建议」才有）。但市场突变等不到明天早上——
// 三家对手同时降价、自己价格跌破历史低位，这类时刻值得主动喊一声。
//
// 设计铁律（防骚扰）：
// - 只在状态「翻转」时推，持续同状态不重复推
// - 同一店同类型翻转有冷却期（默认 12 小时）
// - 用户关了告警模式（alerts_only 之外的静默档）不推
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectSignalFlips, buildFlipMessage } from '../src/services/signalFlipService.mjs';

describe('信号翻转检测', () => {
  it('市场温度 stable → cooling 判为翻转', () => {
    const flips = detectSignalFlips(
      { marketTemp: 'stable', selfPricePosition: 'mid' },
      { marketTemp: 'cooling', selfPricePosition: 'mid' },
    );
    assert.equal(flips.length, 1);
    assert.equal(flips[0].key, 'market_cooling');
    assert.equal(flips[0].severity, 'high');
  });

  it('市场温度 cooling → warming 判为翻转（提价窗口）', () => {
    const flips = detectSignalFlips(
      { marketTemp: 'cooling' },
      { marketTemp: 'warming' },
    );
    assert.equal(flips.length, 1);
    assert.equal(flips[0].key, 'market_warming');
  });

  it('价格位置 mid → low 判为翻转（跌破自身低位）', () => {
    const flips = detectSignalFlips(
      { selfPricePosition: 'mid' },
      { selfPricePosition: 'low' },
    );
    assert.equal(flips.length, 1);
    assert.equal(flips[0].key, 'self_price_low');
  });

  it('状态未变不产生推送（防刷屏）', () => {
    const flips = detectSignalFlips(
      { marketTemp: 'stable', selfPricePosition: 'mid' },
      { marketTemp: 'stable', selfPricePosition: 'mid' },
    );
    assert.equal(flips.length, 0);
  });

  it('首次采集（无上次状态）不推，避免开箱即刷屏', () => {
    assert.equal(detectSignalFlips(null, { marketTemp: 'cooling' }).length, 0);
    assert.equal(detectSignalFlips({}, { marketTemp: 'cooling' }).length, 0);
  });

  it('unknown/缺失状态不触发翻转', () => {
    assert.equal(detectSignalFlips({ marketTemp: 'unknown' }, { marketTemp: 'cooling' }).length, 0);
    assert.equal(detectSignalFlips({ marketTemp: 'stable' }, { marketTemp: null }).length, 0);
  });

  it('多个翻转同时发生都返回', () => {
    const flips = detectSignalFlips(
      { marketTemp: 'stable', selfPricePosition: 'mid' },
      { marketTemp: 'cooling', selfPricePosition: 'low' },
    );
    assert.equal(flips.length, 2);
  });
});

describe('翻转消息文案', () => {
  it('降温提示先别跟降，含具体数字', () => {
    const msg = buildFlipMessage(
      { key: 'market_cooling', severity: 'high' },
      { hotelName: '维也纳国际', marketTrendPct: -2.2, undercutCount: 3 },
    );
    assert.match(msg, /维也纳国际/);
    assert.match(msg, /别.*跟|先别降/);
    assert.match(msg, /2|3/, '应带具体数字');
  });

  it('升温提示提价窗口', () => {
    const msg = buildFlipMessage(
      { key: 'market_warming', severity: 'high' },
      { hotelName: '全季', marketTrendPct: 5.1 },
    );
    assert.match(msg, /全季/);
    assert.match(msg, /提价|窗口|涨/);
  });

  it('低位提示别再降，引导看建议', () => {
    const msg = buildFlipMessage(
      { key: 'self_price_low', severity: 'medium' },
      { hotelName: '喜鹊倾城', selfPercentile: 4 },
    );
    assert.match(msg, /喜鹊倾城/);
    assert.match(msg, /别再降|低位/);
    assert.match(msg, /建议/, '应引导用户回「建议」看详情');
  });

  it('未知翻转类型返回空串（不推垃圾）', () => {
    assert.equal(buildFlipMessage({ key: 'nope', severity: 'low' }, {}), '');
  });
});
