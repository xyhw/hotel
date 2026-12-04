// backend/test/ctripEmptyRoomListDiagnostics.test.mjs
// 诊断留痕（2026-11-02）：
//
// 问题：全库 EMPTY_ROOM_LIST 失败 96 次，全部发生在「查当天」，
// 但接口其实返回了响应（>200 字节），只是没有 saleRoomMap 字段/内容。
// 当前代码把它报成「房态接口 35s 内未返回（可能风控/网络）」（TIMEOUT），
// 诊断方向被完全带偏——运维会去查风控/网络，而真实原因是响应结构问题。
//
// 修复要求：
//   1. 解析失败时留下诊断信息（顶层键、saleRoomMap 状态、响应片段）
//   2. 接口"返回了但解析不出房型"应报 EMPTY_ROOM_LIST，不再冒充 TIMEOUT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseRoomListResponse } from '../src/lib/ctrip-browser.mjs';

const src = readFileSync(new URL('../src/lib/ctrip-browser.mjs', import.meta.url), 'utf8');

describe('parseRoomListResponse 失败时留下诊断', () => {
  it('saleRoomMap 缺失时返回诊断（顶层键 + 片段）', () => {
    const r = parseRoomListResponse({ data: { isRoomListSoldOut: true, foo: 1 } });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'EMPTY_ROOM_LIST');
    assert.ok(r.diagnose, '必须带 diagnose 字段');
    assert.ok(Array.isArray(r.diagnose.dataKeys), 'dataKeys 应为数组');
    assert.ok(r.diagnose.dataKeys.includes('isRoomListSoldOut'), '顶层键应包含 isRoomListSoldOut');
    assert.equal(r.diagnose.reason, 'saleRoomMap_missing');
    assert.ok(typeof r.diagnose.snippet === 'string' && r.diagnose.snippet.length > 0, '应有响应片段');
  });

  it('saleRoomMap 为空对象时返回诊断（reason 区分）', () => {
    const r = parseRoomListResponse({ data: { saleRoomMap: {} } });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'EMPTY_ROOM_LIST');
    assert.equal(r.diagnose.reason, 'saleRoomMap_empty');
  });

  it('诊断片段有长度上限，避免日志被超长响应灌爆', () => {
    const big = { data: { padding: 'x'.repeat(5000) } };
    const r = parseRoomListResponse(big);
    assert.ok(r.diagnose.snippet.length <= 320, `片段应截断，实际 ${r.diagnose.snippet.length}`);
  });

  it('正常响应不带 diagnose（避免污染成功路径）', () => {
    const r = parseRoomListResponse({
      data: {
        saleRoomMap: { '1': { physicalRoomId: '1', name: '大床房', bookingStatusInfo: { remainRoomQuantity: 3 }, priceInfo: { price: 280 } } },
        physicRoomMap: { '1': { id: '1', name: '大床房' } },
      },
    });
    assert.equal(r.ok, true);
    assert.equal(r.diagnose, undefined);
  });
});

describe('_scrapeOnce 不把「解析失败」冒充「接口未返回」', () => {
  it('源码应记录解析失败原因并优先按它报错', () => {
    assert.match(src, /lastParseIssue/, '应记录最后一次解析失败');
    assert.match(src, /EMPTY_ROOM_LIST/, '解析失败必须报 EMPTY_ROOM_LIST');
  });

  it('超时分支必须区分「真超时」与「返回了但解析失败」', () => {
    const timeoutBlock = src.slice(
      src.indexOf('if (!captured) {'),
      src.indexOf('if (!captured) {') + 1400,
    );
    assert.ok(
      timeoutBlock.includes('lastParseIssue'),
      '超时分支应先判断 lastParseIssue：接口返回过就报解析失败而不是 TIMEOUT',
    );
  });
});
