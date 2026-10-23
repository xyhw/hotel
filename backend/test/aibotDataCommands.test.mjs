// 数据类指令:概览 / 未来走势 / 库存房态 / AI建议。
// 关注点:数据缺失时不崩、排版受行数约束、门店名必带。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { handleAibotCommand, parseIntent } from '../src/aibot/commandRouter.mjs';
import { MAX_LINES } from '../src/aibot/replyFormat.mjs';

const BINDING = {
  hotelId: 'WYN1',
  hotelName: '全季郑州高新区科学大道酒店',
  chatid: 'C1',
  status: 'active',
  userId: 'u1',
};

function makeDeps(overrides = {}) {
  return {
    findActiveByChatid: async () => BINDING,
    getTodayPrice: async () => null,
    getRecentAlerts: async () => [],
    ...overrides,
  };
}

const FRAME = (content) => ({
  botId: 'b1',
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

async function reply(cmd, deps) {
  const out = await handleAibotCommand(FRAME(`@酒店助手 ${cmd}`), deps);
  assert.equal(out.kind, 'reply');
  return out.content;
}

describe('意图登记(批次 3 新指令)', () => {
  it('四个新指令都能被识别', () => {
    assert.equal(parseIntent('概览').intent, 'overview');
    assert.equal(parseIntent('日报').intent, 'overview');
    assert.equal(parseIntent('未来7天').intent, 'future');
    assert.equal(parseIntent('趋势').intent, 'future');
    assert.equal(parseIntent('库存').intent, 'stock');
    assert.equal(parseIntent('房态').intent, 'stock');
    assert.equal(parseIntent('AI建议').intent, 'advice');
    assert.equal(parseIntent('建议').intent, 'advice');
  });
});

describe('概览指令', () => {
  it('汇总价格/房型/今日告警', async () => {
    const text = await reply('概览', makeDeps({
      getOverview: async (userId, hotelId) => {
        assert.equal(hotelId, 'WYN1');
        return {
          hotelName: BINDING.hotelName,
          minPrice: 352,
          roomCount: 4,
          tightCount: 2,
          soldOutCount: 0,
          alertCount: 2,
          topAlert: { title: '库存紧张（内置）', severity: 'high' },
        };
      },
    }));
    assert.match(text, /概览/);
    assert.match(text, /全季郑州高新区科学大道酒店/);
    assert.match(text, /352/);
    assert.match(text, /库存紧张/);
  });

  it('无数据时不崩,给出可读提示', async () => {
    const text = await reply('概览', makeDeps({ getOverview: async () => null }));
    assert.match(text, /暂无|尚未采集/);
  });

  it('今日无告警时显示正常,不显示空告警块', async () => {
    const text = await reply('概览', makeDeps({
      getOverview: async () => ({
        hotelName: BINDING.hotelName,
        minPrice: 352,
        roomCount: 4,
        tightCount: 0,
        soldOutCount: 0,
        alertCount: 0,
        topAlert: null,
      }),
    }));
    assert.match(text, /今日告警\s*0|无告警/);
  });
});

describe('未来走势指令', () => {
  it('按天列出未来价格并标注涨跌', async () => {
    const text = await reply('未来', makeDeps({
      getFuturePrices: async (userId, hotelId, days) => {
        assert.equal(hotelId, 'WYN1');
        assert.equal(days, 7);
        return {
          hotelName: BINDING.hotelName,
          days: [
            { date: '2026-10-02', minPrice: 352 },
            { date: '2026-10-03', minPrice: 380 },
            { date: '2026-10-04', minPrice: 360 },
          ],
        };
      },
    }));
    assert.match(text, /未来/);
    assert.match(text, /10-02/);
    assert.match(text, /352/);
    assert.match(text, /380/);
    assert.match(text, /↑/);
    assert.match(text, /↓/);
  });

  it('slots.days 会传给数据层(用户可说「未来3天」)', async () => {
    let askedDays = null;
    await reply('未来3天', makeDeps({
      getFuturePrices: async (userId, hotelId, days) => {
        askedDays = days;
        return { hotelName: BINDING.hotelName, days: [] };
      },
    }));
    assert.equal(askedDays, 3);
  });

  it('无未来数据时给出提示', async () => {
    const text = await reply('未来', makeDeps({ getFuturePrices: async () => null }));
    assert.match(text, /暂无|尚未采集/);
  });
});

describe('库存房态指令', () => {
  it('列出房型库存与紧张度', async () => {
    const text = await reply('库存', makeDeps({
      getTodayPrice: async () => ({
        hotelName: BINDING.hotelName,
        minPrice: 352,
        rooms: [
          { name: '大床房', minPrice: 352, stock: 4, status: '偏少' },
          { name: '双床房', minPrice: 388, stock: 20, status: '充足' },
          { name: '豪华大床房', minPrice: 528, stock: 0, status: '售罄' },
        ],
      }),
    }));
    assert.match(text, /房态|库存/);
    assert.match(text, /大床房/);
    assert.match(text, /售罄/);
    assert.match(text, /剩余|剩 20/);
  });

  it('无数据时给出提示', async () => {
    const text = await reply('库存', makeDeps({ getTodayPrice: async () => null }));
    assert.match(text, /暂无|尚未采集/);
  });

  it('大量房型时受行数约束', async () => {
    const rooms = Array.from({ length: 30 }, (_, i) => ({ name: `房型${i + 1}`, minPrice: 300 + i, stock: i, status: '充足' }));
    const text = await reply('库存', makeDeps({ getTodayPrice: async () => ({ hotelName: BINDING.hotelName, minPrice: 300, rooms }) }));
    assert.ok(text.split('\n').length <= MAX_LINES + 1, `库存回复过长: ${text.split('\n').length} 行`);
  });
});

describe('AI建议指令', () => {
  it('输出定价/趋势/库存/行动四段', async () => {
    const text = await reply('建议', makeDeps({
      getAdvice: async (_userId, hotelId) => {
        assert.equal(hotelId, 'WYN1');
        return {
          hotelName: BINDING.hotelName,
          summary: '近7天均价约 ¥257（样本 181 条）',
          trend: '周末有溢价空间',
          inventory: '紧张房型 2 个',
          action: '建议周末小幅提价试探',
          generatedAt: new Date('2026-10-01T11:50:00Z'),
        };
      },
    }));
    assert.match(text, /建议/);
    assert.match(text, /257/);
    assert.match(text, /周末/);
    assert.match(text, /提价/);
  });

  it('AI 建议为空时提示去 App 查看', async () => {
    const text = await reply('建议', makeDeps({ getAdvice: async () => null }));
    assert.match(text, /暂无|尚未生成/);
  });

  it('只取有内容的段落,不输出空标题', async () => {
    const text = await reply('建议', makeDeps({
      getAdvice: async () => ({ hotelName: BINDING.hotelName, summary: '只是摘要', trend: '', inventory: '', action: '' }),
    }));
    assert.match(text, /只是摘要/);
    assert.doesNotMatch(text, /趋势\s*$/m);
  });

  it('库里 action 自带「建议：」前缀时不重复输出', async () => {
    const text = await reply('建议', makeDeps({
      getAdvice: async () => ({
        hotelName: BINDING.hotelName,
        summary: '',
        trend: '',
        inventory: '',
        action: '建议：维持当前价格带，按房型价差做微调',
      }),
    }));
    assert.match(text, /建议动作\*\*：维持当前价格带/);
    assert.doesNotMatch(text, /建议动作\*\*：建议/, '不应重复「建议：」前缀');
  });

  it('展示为什么这么建议：当包含周末溢价与未来走势信号时正常渲染', async () => {
    const text = await reply('建议', makeDeps({
      getAdvice: async () => ({
        hotelName: BINDING.hotelName,
        summary: '近 7 天均价 ¥260',
        trend: '整体稳定',
        inventory: '房量充足',
        action: '未来周末提前锁高价',
        basis: {
          weekendPremium: 25,
          futureDelta: 15,
        },
        reasonSignals: ['weekendPremium'],
      }),
    }));
    assert.match(text, /为什么这么建议/);
    assert.match(text, /未来周末均价相比平日有约 25% 的溢价需求/);
    assert.match(text, /未来几天远期预订价格整体看涨/);
  });

  it('相对时间拼接不产生多余空格', async () => {
    const text = await reply('建议', makeDeps({
      getAdvice: async () => ({
        hotelName: BINDING.hotelName,
        summary: 's', trend: '', inventory: '', action: '',
        generatedAt: new Date(Date.now() - 13 * 3600 * 1000),
      }),
    }));
    assert.match(text, /基于13 小时前的采集数据/);
  });
});

describe('四个新指令的共同约束', () => {
  it('未绑定的群一律引导绑定,不做业务查询', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => null,
      getOverview: async () => { throw new Error('不应被调用'); },
      getFuturePrices: async () => { throw new Error('不应被调用'); },
      getAdvice: async () => { throw new Error('不应被调用'); },
      getTodayPrice: async () => { throw new Error('不应被调用'); },
    });
    for (const cmd of ['概览', '未来', '库存', '建议']) {
      const text = await reply(cmd, deps);
      assert.match(text, /绑定/, `${cmd} 未绑定时应引导绑定`);
    }
  });

  it('数据层抛错时不冒泡,回复兜底话术', async () => {
    for (const cmd of ['概览', '未来', '库存', '建议']) {
      const text = await reply(cmd, makeDeps({
        getTodayPrice: async () => { throw new Error('db down'); },
        getOverview: async () => { throw new Error('db down'); },
        getFuturePrices: async () => { throw new Error('db down'); },
        getAdvice: async () => { throw new Error('db down'); },
      }));
      assert.match(text, /稍后再试|出现错误/, `${cmd} 应兜底`);
    }
  });

  it('回复均带门店名(多店群防混淆)', async () => {
    const deps = makeDeps({
      getOverview: async () => ({ hotelName: BINDING.hotelName, minPrice: 352, roomCount: 1, tightCount: 0, soldOutCount: 0, alertCount: 0, topAlert: null }),
      getFuturePrices: async () => ({ hotelName: BINDING.hotelName, days: [{ date: '2026-10-02', minPrice: 300 }] }),
      getTodayPrice: async () => ({ hotelName: BINDING.hotelName, minPrice: 352, rooms: [{ name: '房', minPrice: 352, stock: 1, status: '充足' }] }),
      getAdvice: async () => ({ hotelName: BINDING.hotelName, summary: 's', trend: '', inventory: '', action: '' }),
    });
    for (const cmd of ['概览', '未来', '库存', '建议']) {
      const text = await reply(cmd, deps);
      assert.ok(text.includes(BINDING.hotelName), `${cmd} 回复缺少门店名`);
    }
  });
});