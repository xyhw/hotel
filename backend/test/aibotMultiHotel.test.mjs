// 一群多店:一个群可绑定多家门店,查询默认落在「当前门店」。
// 反向约束不变:一店一群(userId+hotelId 唯一),故不会出现一店散落多群。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { handleAibotCommand, parseIntent } from '../src/aibot/commandRouter.mjs';

const HOTEL_A = { _id: 'b1', hotelId: 'HA', hotelName: '汉庭·甲店', chatid: 'C1', status: 'active', userId: 'u1' };
const HOTEL_B = { _id: 'b2', hotelId: 'HB', hotelName: '如家·乙店', chatid: 'C1', status: 'active', userId: 'u1' };

const FRAME = (content) => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: {
      chatid: 'C1',
      chattype: 'group',
      from: { userid: 'u1' },
      text: { content },
    },
  },
});

// 多店桩:listActiveByChatid 返回本群全部 active 绑定
function multiDeps(overrides = {}) {
  const priced = [];
  return {
    _priced: priced,
    listActiveByChatid: async () => [HOTEL_A, HOTEL_B],
    getTodayPrice: async (hotelId) => {
      priced.push(hotelId);
      return { hotelName: hotelId === 'HA' ? '汉庭·甲店' : '如家·乙店', minPrice: hotelId === 'HA' ? 300 : 400, rooms: [] };
    },
    getRecentAlerts: async () => [],
    getCompetitorCompare: async () => null,
    ...overrides,
  };
}

async function reply(cmd, deps) {
  const out = await handleAibotCommand(FRAME(`@机器人 ${cmd}`), deps);
  assert.equal(out.kind, 'reply');
  return out.content;
}

describe('一群多店:当前门店解析', () => {
  it('默认查询落在「当前门店」(chatSelectedAt 最大者)', async () => {
    const a = { ...HOTEL_A, chatSelectedAt: new Date('2026-10-01T10:00:00Z') };
    const b = { ...HOTEL_B, chatSelectedAt: new Date('2026-10-01T11:00:00Z') };
    const deps = multiDeps({ listActiveByChatid: async () => [a, b] });
    const text = await reply('价格', deps);
    assert.match(text, /如家·乙店/, '应查最近选中的乙店');
  });

  it('缺失 chatSelectedAt 时回退 activatedAt', async () => {
    const a = { ...HOTEL_A, chatSelectedAt: null, activatedAt: new Date('2026-10-01T09:00:00Z') };
    const b = { ...HOTEL_B, chatSelectedAt: null, activatedAt: new Date('2026-10-01T12:00:00Z') };
    const deps = multiDeps({ listActiveByChatid: async () => [a, b] });
    const text = await reply('价格', deps);
    assert.match(text, /如家·乙店/);
  });

  it('全部缺失时间字段时仍能确定一家,不报错', async () => {
    const deps = multiDeps({
      listActiveByChatid: async () => [{ ...HOTEL_A, chatSelectedAt: null, activatedAt: null }, { ...HOTEL_B, chatSelectedAt: null, activatedAt: null }],
    });
    const text = await reply('价格', deps);
    assert.match(text, /汉庭·甲店|如家·乙店/);
  });

  it('单店群行为不变(向后兼容)', async () => {
    const deps = multiDeps({ listActiveByChatid: async () => [HOTEL_A] });
    const text = await reply('价格', deps);
    assert.match(text, /汉庭·甲店/);
  });
});

describe('一群多店:本群酒店指令', () => {
  it('列出本群门店并标记当前门店', async () => {
    const a = { ...HOTEL_A, chatSelectedAt: new Date('2026-10-01T10:00:00Z') };
    const b = { ...HOTEL_B, chatSelectedAt: new Date('2026-10-01T11:00:00Z') };
    const text = await reply('本群酒店', multiDeps({ listActiveByChatid: async () => [a, b] }));
    assert.match(text, /本群/);
    assert.match(text, /汉庭·甲店/);
    assert.match(text, /如家·乙店/);
    assert.match(text, /当前/, '应标出当前门店');
  });

  it('单店群也给出明确反馈', async () => {
    const text = await reply('本群酒店', multiDeps({ listActiveByChatid: async () => [HOTEL_A] }));
    assert.match(text, /汉庭·甲店/);
  });

  it('群无绑定时引导绑定', async () => {
    const text = await reply('本群酒店', multiDeps({ listActiveByChatid: async () => [] }));
    assert.match(text, /绑定/);
  });
});

describe('一群多店:切换指令', () => {
  it('切换 2 把第 2 家设为当前门店', async () => {
    let switched = null;
    const a = { ...HOTEL_A, chatSelectedAt: new Date('2026-10-01T10:00:00Z') };
    const b = { ...HOTEL_B, chatSelectedAt: new Date('2026-10-01T09:00:00Z') };
    const text = await reply('切换 2', multiDeps({
      listActiveByChatid: async () => [a, b],
      switchChatHotel: async (chatid, binding) => { switched = { chatid, hotelId: binding.hotelId }; },
    }));
    assert.match(text, /如家·乙店/);
    assert.deepEqual(switched, { chatid: 'C1', hotelId: 'HB' });
  });

  it('序号越界时提示可用范围,不做切换', async () => {
    let switched = false;
    const text = await reply('切换 9', multiDeps({
      listActiveByChatid: async () => [HOTEL_A, HOTEL_B],
      switchChatHotel: async () => { switched = true; },
    }));
    assert.match(text, /1\s*[-–~到]\s*2|只有 2/);
    assert.equal(switched, false);
  });

  it('未给序号时给出用法', async () => {
    const text = await reply('切换', multiDeps());
    assert.match(text, /用法|序号|切换 <序号>/);
  });

  it('单店群切换时提示无需切换', async () => {
    const text = await reply('切换 1', multiDeps({ listActiveByChatid: async () => [HOTEL_A] }));
    assert.match(text, /只有一家|唯一|无需切换/);
  });
});

describe('一群多店:查询带序号(一次性指定门店)', () => {
  it('「价格 2」查第 2 家,但不改变当前门店', async () => {
    let switched = false;
    const deps = multiDeps({
      listActiveByChatid: async () => [HOTEL_A, HOTEL_B],
      switchChatHotel: async () => { switched = true; },
    });
    const text = await reply('价格 2', deps);
    assert.match(text, /如家·乙店/);
    assert.equal(switched, false, '一次性查询不应改变当前门店');
  });

  it('「价格 1」查第 1 家', async () => {
    const text = await reply('价格 1', multiDeps());
    assert.match(text, /汉庭·甲店/);
  });

  it('序号越界时提示范围', async () => {
    const text = await reply('价格 5', multiDeps());
    assert.match(text, /1\s*[-–~到]\s*2|只有 2/);
  });

  it('单店群带序号查询照常工作', async () => {
    const text = await reply('价格 1', multiDeps({ listActiveByChatid: async () => [HOTEL_A] }));
    assert.match(text, /汉庭·甲店/);
  });
});

describe('一群多店:向后兼容与降级', () => {
  it('数据层只提供 findActiveByChatid(旧契约)时仍可用', async () => {
    const deps = {
      findActiveByChatid: async () => HOTEL_A,
      getTodayPrice: async (_userId, hid) => { assert.equal(hid, 'HA'); return { hotelName: '汉庭·甲店', minPrice: 300, rooms: [] }; },
    };
    const text = await reply('价格', deps);
    assert.match(text, /汉庭·甲店/);
  });

  it('无 listActiveByChatid 时「本群酒店」降级为可用提示,不抛错', async () => {
    const deps = { findActiveByChatid: async () => HOTEL_A };
    const text = await reply('本群酒店', deps);
    assert.match(text, /汉庭·甲店|暂不支持/);
  });
});

describe('一群多店:意图与槽位', () => {
  it('本群酒店 / 切换 都能被识别', () => {
    assert.equal(parseIntent('本群酒店').intent, 'chat_hotels');
    assert.equal(parseIntent('群内门店').intent, 'chat_hotels');
    assert.equal(parseIntent('切换 2').intent, 'switch');
    assert.equal(parseIntent('切换 2').slots.index, 2);
  });
});

describe('绑定成功文案:多店群要告知怎么切', () => {
  async function bind(after) {
    const { hashBindingCode } = await import('../src/aibot/bindingCode.mjs');
    const pending = {
      _id: 'b9',
      hotelId: 'HC',
      hotelName: '全季·丙店',
      botRef: 'bot1',
      status: 'pending',
      bindingCodeHash: hashBindingCode('HR-AB12CD'),
      bindingCodeExpireAt: new Date(Date.now() + 60000),
    };
    const out = await handleAibotCommand(FRAME('@机器人 绑定 HR-AB12CD'), {
      findPendingByCode: async () => pending,
      getBindingBotId: async () => 'bot-1',
      activateBinding: async () => {},
      listActiveByChatid: async () => after,
    });
    return out.content;
  }

  it('单店群: 给常规引导', async () => {
    const text = await bind([{ ...HOTEL_A }]);
    assert.match(text, /已绑定「全季·丙店」/);
    assert.match(text, /告警与查询服务/);
  });

  it('多店群: 提示本群门店数与切换方式', async () => {
    const text = await bind([{ ...HOTEL_A }, { ...HOTEL_B, hotelId: 'HC', hotelName: '全季·丙店' }]);
    assert.match(text, /本群现有 2 家门店/);
    assert.match(text, /切换/);
    assert.match(text, /本群酒店/);
  });

  it('回查门店数异常不影响绑定成功提示', async () => {
    const text = await bind(null);
    assert.match(text, /已绑定「全季·丙店」/);
  });
});

describe('唯一索引冲突:给可自救的文案', () => {
  it('E11000 不吐「执行出现错误」,而是指出冲突与出路', async () => {
    const { hashBindingCode } = await import('../src/aibot/bindingCode.mjs');
    const pending = {
      _id: 'b9', hotelId: 'HA', hotelName: '汉庭·甲店', botRef: 'bot1', status: 'pending',
      bindingCodeHash: hashBindingCode('HR-AB12CD'),
      bindingCodeExpireAt: new Date(Date.now() + 60000),
    };
    const dup = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const out = await handleAibotCommand(FRAME('@机器人 绑定 HR-AB12CD'), {
      findPendingByCode: async () => pending,
      getBindingBotId: async () => 'bot-1',
      activateBinding: async () => { throw dup; },
    });
    assert.match(out.content, /已存在绑定/);
    assert.match(out.content, /解绑|本群酒店/);
    assert.doesNotMatch(out.content, /执行出现错误/);
  });
});