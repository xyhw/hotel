// 信号翻转推送接入（2026-10-19）：
// detectSignalFlips 是纯函数（已单测），这里测接入层的门控与冷却——
// 什么时候该推、推完怎么记账、什么情况必须闭嘴。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { maybePushSignalFlip } from '../src/services/signalFlipService.mjs';

const CUR = {
  marketTemp: 'cooling',
  selfPricePosition: 'mid',
  selfPercentile: 30,
  marketTrendPct: -3.5,
  undercutCount: 3,
};

function makeDeps(over = {}) {
  const sent = [];
  return {
    findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'every' }),
    findPrevRecord: async () => ({ pointAdvice: { basis: { marketTemp: 'stable', selfPricePosition: 'mid' } } }),
    countRecentFlipPush: async () => 0,
    logOp: async () => ({}),
    sendFlip: async (payload) => { sent.push(payload); return { ok: true }; },
    sentRef: sent,
    ...over,
  };
}

describe('信号翻转推送接入', () => {
  it('发生翻转且无冷却时推送', async () => {
    const deps = makeDeps();
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: '维也纳国际', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 1);
    assert.equal(deps.sentRef.length, 1);
    assert.match(deps.sentRef[0].content, /维也纳国际/);
  });

  it('同时多个翻转合并为一条推送（不刷屏）', async () => {
    const deps = makeDeps();
    // stable→cooling + mid→low 同时发生
    const r = await maybePushSignalFlip(
      {
        userId: 'u1', hotelId: 'H1', hotelName: '维也纳国际',
        current: { marketTemp: 'cooling', selfPricePosition: 'low', marketTrendPct: -3, undercutCount: 3, selfPercentile: 3 },
      },
      deps,
    );
    assert.equal(r.pushed, 2, '两个翻转都推了');
    assert.equal(deps.sentRef.length, 1, '但只发一条消息');
    assert.match(deps.sentRef[0].content, /集体降价/);
    assert.match(deps.sentRef[0].content, /低位/);
  });

  it('合并推送时每个类型各自记冷却', async () => {
    const logged = [];
    const deps = makeDeps({ logOp: async (doc) => { logged.push(doc); } });
    await maybePushSignalFlip(
      {
        userId: 'u1', hotelId: 'H1', hotelName: 'X',
        current: { marketTemp: 'cooling', selfPricePosition: 'low', marketTrendPct: -3, undercutCount: 3 },
      },
      deps,
    );
    assert.equal(logged.length, 2, '两个类型各自记账（独立冷却）');
    const keys = logged.map(l => l.detail?.key).sort();
    assert.deepEqual(keys, ['market_cooling', 'self_price_low']);
  });

  it('无翻转时不推', async () => {
    const deps = makeDeps({
      findPrevRecord: async () => ({ pointAdvice: { basis: { marketTemp: 'cooling', selfPricePosition: 'mid' } } }),
    });
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 0);
    assert.equal(deps.sentRef.length, 0);
  });

  it('冷却期内不推（同店同类型 12 小时内只推一次）', async () => {
    const deps = makeDeps({ countRecentFlipPush: async () => 1 });
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 0);
    assert.equal(r.reason, 'cooldown');
  });

  it('用户选择了「只在日报时通知」则不推翻转', async () => {
    const deps = makeDeps({ findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'daily' }) });
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 0);
    assert.equal(r.reason, 'notify_off');
  });

  it('alerts_only 用户应该收到（翻转本身就是告警）', async () => {
    const deps = makeDeps({ findUser: async () => ({ _id: 'u1', isActive: true, scrapeNotifyMode: 'alerts_only' }) });
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 1);
  });

  it('用户不存在/停用不推', async () => {
    const deps = makeDeps({ findUser: async () => null });
    const r = await maybePushSignalFlip({ userId: 'u1', hotelId: 'H1', current: CUR }, deps);
    assert.equal(r.pushed, 0);
  });

  it('首次采集（无上次记录）不推', async () => {
    const deps = makeDeps({ findPrevRecord: async () => null });
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 0);
    assert.equal(deps.sentRef.length, 0);
  });

  it('推送失败不抛错（不能拖垮采集流程）', async () => {
    const deps = makeDeps({ sendFlip: async () => { throw new Error('network down'); } });
    const r = await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(r.pushed, 0);
    assert.ok(r.error, '应记录错误但不抛');
  });

  it('推送成功后记账（用于冷却判断）', async () => {
    const logged = [];
    const deps = makeDeps({ logOp: async (doc) => { logged.push(doc); } });
    await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR },
      deps,
    );
    assert.equal(logged.length, 1);
    assert.match(String(logged[0].action), /signal_flip/);
  });

  it('查询上次记录时排除本次（否则永远比不出翻转）', async () => {
    let gotExclude = 'NOT_CALLED';
    const deps = makeDeps({
      findPrevRecord: async (_uid, _hid, excludeId) => {
        gotExclude = excludeId;
        return { pointAdvice: { basis: { marketTemp: 'stable', selfPricePosition: 'mid' } } };
      },
    });
    await maybePushSignalFlip(
      { userId: 'u1', hotelId: 'H1', hotelName: 'X', current: CUR, recordId: 'REC_CUR' },
      { ...deps, excludeRecordId: 'REC_CUR' },
    );
    assert.equal(gotExclude, 'REC_CUR', '应把本次记录 id 传下去用于排除');
  });
});
