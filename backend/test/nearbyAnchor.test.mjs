// 「附近 <店名>」锚点查询（2026-11-04 用户拍板）
//
// 需求：用户不点位置，直接打字「附近 汉庭万科广场」「附近的酒店 全季绿博大道」，
//   机器人用店名解析出该店官方坐标（华住 aggregateSearchPrompt 直接返回 location），
//   以此为原点复用既有 nearby 全链路（华住多环网格 + 锦江 + 自有库兜底）。
// 依据：实测 aggregateSearchPrompt 命中店名前缀即返回单家 Hotel 候选 + 官方高德坐标。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseNearbyAnchor,
  resolveHuazhuAnchorKeyword,
} from '../src/aibot/nearbyHotels.mjs';
import { handleAibotCommand, HANDLER_NO_REPLY } from '../src/aibot/commandRouter.mjs';

describe('parseNearbyAnchor（店名锚点提取）', () => {
  it('剥离触发词取店名', () => {
    assert.deepEqual(parseNearbyAnchor('附近 汉庭万科广场'), { anchor: '汉庭万科广场' });
    assert.deepEqual(parseNearbyAnchor('附近的酒店 全季绿博大道'), { anchor: '全季绿博大道' });
    assert.deepEqual(parseNearbyAnchor('附近酒店 桔子中原万达'), { anchor: '桔子中原万达' });
    assert.deepEqual(parseNearbyAnchor('附近门店 星程高新万达'), { anchor: '星程高新万达' });
  });

  it('纯「附近」无锚点 → null', () => {
    assert.equal(parseNearbyAnchor('附近'), null);
    assert.equal(parseNearbyAnchor('附近的酒店'), null);
  });

  it('纯坐标句不产生锚点（坐标路由优先，别抢）', () => {
    assert.equal(parseNearbyAnchor('附近 34.759,113.890'), null);
    assert.equal(parseNearbyAnchor('附近 34.759 113.890 郑州绿博大道'), null);
  });
});

describe('resolveHuazhuAnchorKeyword（华住店名 → 官方坐标）', () => {
  it('命中 Hotel 候选 → 返回坐标 + hotelId + 店名', async () => {
    const point = await resolveHuazhuAnchorKeyword('全季郑州绿博大道', {
      cityName: '郑州',
      aggregateSearchPrompt: async ({ searchWord }) => ({
        content: { searchList: [{
          searchType: 'Hotel',
          code: '9026115',
          displayName: '全季郑州绿博大道方特旅游度假区酒店',
          location: { lat: 34.759924, lon: 113.890549 },
        }] },
        searchWord,
      }),
    });
    assert.ok(point);
    assert.equal(point.lat, 34.759924);
    assert.equal(point.lng, 113.890549);
    assert.equal(point.providerHotelId, '9026115');
    assert.match(point.name, /全季郑州绿博大道/);
  });

  it('非 Hotel 候选（POI/城市）被过滤 → null', async () => {
    const point = await resolveHuazhuAnchorKeyword('万达', {
      cityName: '郑州',
      aggregateSearchPrompt: async () => ({
        content: { searchList: [{
          searchType: 'Poi', displayName: '中原万达',
          location: { lat: 34.7, lon: 113.5 },
        }] },
      }),
    });
    assert.equal(point, null);
  });

  it('搜索异常吞掉返回 null（不影响主流程）', async () => {
    const point = await resolveHuazhuAnchorKeyword('全季', {
      cityName: '郑州',
      aggregateSearchPrompt: async () => { throw new Error('boom'); },
    });
    assert.equal(point, null);
  });
});

// ---- commandRouter 集成：单聊「附近 <店名>」 ----

const SINGLE_FRAME = (content) => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: { msgid: 'm-a', chatid: 'c-a', chattype: 'single', msgtype: 'text', text: { content }, from: { userid: 'u-a' } },
    headers: { req_id: 'req-a' },
  },
});

function makeNearbyDeps(overrides = {}) {
  return {
    findIdentity: async () => ({ status: 'active', userId: 'u-a' }),
    listUserHotels: async () => [],
    searchNearbyHotels: async (lat, lng, options = {}) => ({
      ok: true,
      rows: [
        { providerId: 'huazhu', hotelId: 'huazhu:h1', name: '汉庭郑州高新区万科广场酒店', distance: 843, lat: 34.804658, lng: 113.523772 },
        { providerId: 'jinjiang', hotelId: 'jinjiang:j1', name: '锦江之星郑州高新店', distance: 2100, lat: 34.81, lng: 113.53 },
      ],
      ...overrides.nearbyResult,
    }),
    resolveNearbyAnchor: overrides.resolveNearbyAnchor ?? (async (anchor) => {
      if (anchor.includes('万科广场')) return { lat: 34.804658, lng: 113.523772, name: '汉庭郑州高新区万科广场酒店' };
      return null;
    }),
  };
}

describe('单聊「附近 <店名>」锚点集成', () => {
  it('锚点解析成功 → 以店为原点查附近，回执标注原点', async () => {
    const out = await handleAibotCommand(SINGLE_FRAME('附近 汉庭万科广场'), makeNearbyDeps());
    assert.notEqual(out, HANDLER_NO_REPLY);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /万科广场/, '回执应标注锚点原点');
    assert.match(out.content, /华住/);
  });

  it('锚点搜不到店 → 引导发位置而不是报错', async () => {
    const out = await handleAibotCommand(SINGLE_FRAME('附近 不存在的店xyz'), makeNearbyDeps());
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /位置|坐标/);
  });

  it('未注入 resolveNearbyAnchor 时保持旧行为（发位置引导）', async () => {
    const deps = makeNearbyDeps();
    delete deps.resolveNearbyAnchor;
    const out = await handleAibotCommand(SINGLE_FRAME('附近 汉庭万科广场'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /位置/);
  });
});
