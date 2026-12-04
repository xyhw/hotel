// 飞书「位置消息 → 附近门店」端到端守护（方案 A）
//
// 需求（2026-11-03 用户拍板）：
//   在飞书单聊里发一个「位置」，机器人回该坐标附近的华住与锦江门店；
//   两个集团各取最多 10 家，合并后按距离由近及远排序；某集团不足 10 家就输出实际能查到的全部。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseFeishuLocationMessage } from '../src/feishu/locationMessage.mjs';
import { buildNearbyHotelsReply, pickTopPerProvider, NEARBY_PER_PROVIDER_LIMIT } from '../src/aibot/nearbyHotels.mjs';

describe('飞书位置消息解析', () => {
  it('解析真实 location content（经纬度为字符串）', () => {
    const parsed = parseFeishuLocationMessage(JSON.stringify({
      latitude: '34.759924',
      longitude: '113.890549',
      name: '郑州绿博大道',
    }));
    assert.ok(parsed);
    assert.equal(parsed.lat, 34.759924);
    assert.equal(parsed.lng, 113.890549);
    assert.equal(parsed.name, '郑州绿博大道');
  });

  it('经纬度为数字时同样解析', () => {
    const parsed = parseFeishuLocationMessage({ latitude: 33.7354, longitude: 113.327 });
    assert.ok(parsed);
    assert.equal(parsed.lat, 33.7354);
    assert.equal(parsed.lng, 113.327);
  });

  it('缺失/非法坐标返回 null（不误判为 0,0）', () => {
    assert.equal(parseFeishuLocationMessage('{}'), null);
    assert.equal(parseFeishuLocationMessage(JSON.stringify({ latitude: 'abc', longitude: '1' })), null);
    assert.equal(parseFeishuLocationMessage(null), null);
    assert.equal(parseFeishuLocationMessage('not-json'), null);
  });
});

describe('各集团取前 N 家 + 全局按距离排序', () => {
  const rows = [
    { hotelId: 'jj-1', providerId: 'jinjiang', name: '锦江1', distance: 900 },
    { hotelId: 'hz-1', providerId: 'huazhu', name: '华住1', distance: 300 },
    { hotelId: 'jj-2', providerId: 'jinjiang', name: '锦江2', distance: 1200 },
    { hotelId: 'hz-2', providerId: 'huazhu', name: '华住2', distance: 500 },
    { hotelId: 'ctrip-1', providerId: 'ctrip', name: '携程1', distance: 100 },
  ];

  it('每集团截断到 10 家，携程不进候选', () => {
    const picked = pickTopPerProvider(rows);
    assert.equal(picked.filter((r) => r.providerId === 'jinjiang').length, 2);
    assert.equal(picked.filter((r) => r.providerId === 'huazhu').length, 2);
    assert.equal(picked.filter((r) => r.providerId === 'ctrip').length, 0, '携程不参与附近门店');
  });

  it('超过 10 家时按距离取最近 10 家', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({
      hotelId: `hz-${i}`,
      providerId: 'huazhu',
      name: `华住${i}`,
      distance: 100 * (i + 1),
    }));
    const picked = pickTopPerProvider(many);
    assert.equal(picked.length, NEARBY_PER_PROVIDER_LIMIT);
    assert.deepEqual(picked.map((r) => r.hotelId), Array.from({ length: 10 }, (_, i) => `hz-${i}`));
  });

  it('合并结果按距离由近及远排序', () => {
    const picked = pickTopPerProvider(rows);
    const distances = picked.map((r) => Number(r.distance));
    assert.deepEqual(distances, [...distances].sort((a, b) => a - b));
  });

  it('距离缺失的行排在最后而非被丢弃', () => {
    const withNull = [
      { hotelId: 'a', providerId: 'huazhu', name: 'A', distance: null },
      { hotelId: 'b', providerId: 'jinjiang', name: 'B', distance: 500 },
    ];
    const picked = pickTopPerProvider(withNull);
    assert.equal(picked.length, 2);
    assert.equal(picked[0].hotelId, 'b');
    assert.equal(picked[1].hotelId, 'a');
  });
});

describe('附近门店回执文案', () => {
  it('分集团分区展示 + 距离 + 总数', () => {
    const text = buildNearbyHotelsReply({
      ok: true,
      city: '郑州',
      origin: { lat: 34.759924, lng: 113.890549 },
      rows: [
        { hotelId: 'hz-1', providerId: 'huazhu', name: '全季郑州绿博大道店', brand: '全季', distance: 300, price: 288 },
        { hotelId: 'jj-1', providerId: 'jinjiang', name: '维也纳郑州方特店', brand: '维也纳', distance: 900, price: 250 },
      ],
    });
    assert.match(text, /附近门店/);
    assert.match(text, /华住/);
    assert.match(text, /锦江/);
    assert.match(text, /全季郑州绿博大道店/);
    assert.match(text, /维也纳郑州方特店/);
    assert.match(text, /300米|0\.3公里/);
  });

  it('某集团不足 10 家只输出实际数量，不补占位', () => {
    const text = buildNearbyHotelsReply({
      ok: true,
      city: '平顶山',
      origin: { lat: 33.7354, lng: 113.327 },
      rows: [
        { hotelId: 'hz-1', providerId: 'huazhu', name: '全季平顶山万达广场酒店', distance: 0 },
      ],
    });
    assert.match(text, /华住（1 家）/);
    assert.equal(text.includes('锦江（'), false, '锦江无结果时不应出现该分区表头');
    assert.equal(/^1\. .+\n2\. /m.test(text), false, '不应出现补位行');
  });

  it('两家都没有 → 明确空态文案', () => {
    const text = buildNearbyHotelsReply({ ok: true, city: '某地', origin: { lat: 1, lng: 1 }, rows: [] });
    assert.match(text, /没有|未找到|暂无/);
  });
});

describe('路由源码守护：飞书位置消息必须放行并接入附近门店', () => {
  it('eventRouter 放行 location 消息类型', () => {
    const src = readFileSync(new URL('../src/feishu/eventRouter.mjs', import.meta.url), 'utf8');
    assert.ok(src.includes("'location'"), 'eventRouter 须识别 message_type=location');
    assert.ok(src.includes('parseFeishuLocationMessage'), 'eventRouter 须复用位置解析工具');
  });

  it('catalog 登记 nearby 意图（帮助可见）', () => {
    const src = readFileSync(new URL('../src/aibot/catalog.mjs', import.meta.url), 'utf8');
    assert.ok(src.includes("key: 'nearby'"), 'catalog 须登记 nearby 意图');
    assert.ok(/附近/.test(src), 'nearby 意图文案须含「附近」');
  });
});
