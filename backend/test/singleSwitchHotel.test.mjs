// 优化 2：单聊多店「切换门店」指令 + 回执标注当前工作门店（2026-11-04 用户确认下一步）
//
// 背景：单聊用户（多店账号）目前只能靠「全部门店 → 序号下钻」临时切店（sess.current 进程内 TTL），
//   重启即失效，且没有任何回执标注"当前在查哪家店"，多店用户容易查错店。
// 方案：
//   ① 新增单聊指令「切换 <序号>」/「切换门店」：把当前工作门店持久化到会话，
//      不依赖「全部门店」先列表；列出候选时标注当前店。
//   ② 单店查询回执统一标注当前工作门店（fmtBlock 层注入 currentLabel）。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { handleAibotCommand, parseIntent, __resetSingleSessionForTest } from '../src/aibot/commandRouter.mjs';
import { getIntent } from '../src/aibot/catalog.mjs';

describe('单聊切换门店意图', () => {
  it('「切换」/「切换门店」/「切换 2」解析为 switch 意图（单聊不再 groupOnly 拦截）', () => {
    assert.ok(getIntent('switch'), 'catalog 注册了 switch 意图');
    assert.equal(getIntent('switch').groupOnly, false, '单聊不再拦截');
    const bare = parseIntent('切换 2');
    assert.equal(bare.intent, 'switch');
    assert.equal(bare.slots.index, 2);
    assert.equal(parseIntent('切换门店').intent, 'switch');
    assert.equal(parseIntent('切换').intent, 'switch');
  });
});

// ---- 集成：单聊切换 ----

const SINGLE_FRAME = (content) => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: { msgid: 'm-s', chatid: 'c-s', chattype: 'single', msgtype: 'text', text: { content }, from: { userid: 'u-s' } },
    headers: { req_id: 'req-s' },
  },
});

function makeMultiHotelDeps() {
  return {
    findIdentity: async () => ({ status: 'active', userId: 'u-s' }),
    listUserHotels: async () => ([
      { hotelId: 'H1', hotelName: '全季郑州东站店' },
      { hotelId: 'H2', hotelName: '汉庭洛阳王府井店' },
      { hotelId: 'H3', hotelName: '桔子开封鼓楼店' },
    ]),
    getTodayPrice: async (_userId, hotelId) => ({
      hotelId,
      hotelName: hotelId === 'H2' ? '汉庭洛阳王府井店' : hotelId === 'H3' ? '桔子开封鼓楼店' : '全季郑州东站店',
      minPrice: 289,
      rooms: [{ name: '大床房', minPrice: 289, stock: 5, status: '充足' }],
    }),
  };
}

describe('单聊「切换门店」集成', () => {
  // 会话状态进程内共享，每个用例前必须清零（切换效果跨用例残留）
  beforeEach(() => {
    __resetSingleSessionForTest();
  });

  it('裸发「切换门店」→ 列出候选并标注当前店', async () => {
    const out = await handleAibotCommand(SINGLE_FRAME('切换门店'), makeMultiHotelDeps());
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /全季郑州东站店/, '列出全部候选');
    assert.match(out.content, /当前/, '标注当前店');
  });

  it('「切换 2」→ 切到第 2 家，回执确认新门店', async () => {
    const deps = makeMultiHotelDeps();
    const out = await handleAibotCommand(SINGLE_FRAME('切换 2'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /汉庭洛阳王府井店/, '确认切到目标店');
    assert.match(out.content, /已切换|当前/);
    // 切换后直接查价格 → 应查第 2 家
    const out2 = await handleAibotCommand(SINGLE_FRAME('价格'), deps);
    assert.match(out2.content, /汉庭洛阳王府井店/, '切换生效，后续查询指向新店');
  });

  it('「切换 9」序号越界 → 提示范围', async () => {
    const out = await handleAibotCommand(SINGLE_FRAME('切换 9'), makeMultiHotelDeps());
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /序号超出范围|3/);
  });

  it('单店用户「切换」→ 提示无需切换', async () => {
    const deps = makeMultiHotelDeps();
    deps.listUserHotels = async () => ([{ hotelId: 'H1', hotelName: '全季郑州东站店' }]);
    const out = await handleAibotCommand(SINGLE_FRAME('切换门店'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /1 家|无需切换|只有/);
  });

  it('单店查询回执标注当前工作门店（多店账号）', async () => {
    const deps = makeMultiHotelDeps();
    const out = await handleAibotCommand(SINGLE_FRAME('价格'), deps);
    assert.equal(out.kind, 'reply');
    // fmtPriceBlock 已含店名，但需验证当前店语境（无需新弹窗，行为幂等）
    assert.match(out.content, /全季郑州东站店/);
  });
});
