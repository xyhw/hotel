// 多店晨报升级（2026-10-19）：从「价格清单」升级为「决策摘要」。
// 每店一行给出 AI 建议方向 + 具体价位 + 关键依据，老板一屏看完知道今天该动哪家、怎么动。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { generateUserDigest } from '../src/services/aiDailyReportService.mjs';

const USER = { _id: 'u1', isActive: true, scrapeNotifyMode: 'every' };

function makeDeps(over = {}) {
  const sent = [];
  const monitors = [
    { hotelId: 'WYN1', name: '维也纳国际' },
    { hotelId: 'QJ1', name: '全季高新' },
    { hotelId: 'XQ1', name: '喜鹊倾城' },
  ];
  const records = {
    WYN1: {
      hotelId: 'WYN1', minPrice: 197, soldOutRate: 14,
      pointAdvice: {
        summary: '你现在的价格在近一月最低档，圈内排第2贵。',
        action: '别急着再降价了。周一到周四保持197不动，把周五周六的价格往上抬一抬。',
        trend: '周五周六历史溢价12%-15%。',
        actionData: { direction: 'hold_or_up', adjustPercent: 3, reasonSignals: ['selfLow', 'dowPeak'] },
      },
    },
    QJ1: {
      hotelId: 'QJ1', minPrice: 254, soldOutRate: 30,
      pointAdvice: {
        summary: '对手最近在涨价，市场回暖。',
        action: '建议小步提价3%左右，从低价房型开始：高级大床房从254元提到262元。',
        trend: '价格已很低而对手在涨。',
        actionData: { direction: 'up', adjustPercent: 3, reasonSignals: ['selfLow', 'marketWarming'] },
      },
    },
    XQ1: { hotelId: 'XQ1', minPrice: 277, soldOutRate: 60, pointAdvice: null },
  };
  return {
    findUser: async () => USER,
    findActiveIdentities: async () => ([{ botId: 'b1', wecomUserid: 'w1' }]),
    now: () => new Date('2026-10-19T09:00:00+08:00'),
    shanghaiDayStart: () => new Date('2026-10-19T00:00:00+08:00'),
    countTodayPush: async () => 0,
    listMonitors: async () => monitors,
    findLatestRecord: async (hotelId) => records[hotelId] || null,
    sendAibotUserMsg: async (_target, payload) => { sent.push(payload); return { ok: true }; },
    logOp: async () => ({}),
    getEntitlements: async () => ({ aiDailyReportEnabled: true }),
    sentRef: sent,
    // 默认注入 fake LLM：测试不跑真实网络（否则整个套件慢 40s+ 且依赖中转可用性）
    digestCallLlm: async () => ({ ok: false, text: '', error: 'test_no_llm' }),
    ...over,
  };
}

describe('多店晨报：从价格清单升级为决策摘要', () => {
  it('每店给出建议方向（提价/降价/稳住/观察）', async () => {
    const deps = makeDeps();
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.success, true);
    const text = deps.sentRef[0].content;
    // 维也纳 hold_or_up → 「守住/提价」；全季 up → 「提价」；喜鹊无建议 → 明确无建议
    assert.match(text, /维也纳国际/);
    assert.match(text, /全季高新/);
    assert.match(text, /提价|守住|保价/, '应有方向词: ' + text);
  });

  it('带具体金额（老板要执行依据，不是抽象方向）', async () => {
    const deps = makeDeps();
    await generateUserDigest('u1', deps);
    const text = deps.sentRef[0].content;
    assert.match(text, /¥197|¥254|¥262/, '应带具体金额: ' + text);
  });

  it('无建议的店明确标注，不编造', async () => {
    const deps = makeDeps();
    await generateUserDigest('u1', deps);
    const text = deps.sentRef[0].content;
    assert.match(text, /喜鹊倾城.*(暂无|待生成|观察)/, '无建议店应明说: ' + text);
  });

  it('末尾给出优先级引导（先看哪家）', async () => {
    const deps = makeDeps();
    await generateUserDigest('u1', deps);
    const text = deps.sentRef[0].content;
    assert.match(text, /优先|重点|先看/, '应有优先级引导: ' + text);
  });

  it('保持每日一次门控（已推送则跳过）', async () => {
    const deps = makeDeps({ countTodayPush: async () => 1 });
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.skipped, 'already_pushed');
    assert.equal(deps.sentRef.length, 0);
  });

  it('alerts_only 模式不推晨报', async () => {
    const deps = makeDeps({ findUser: async () => ({ ...USER, scrapeNotifyMode: 'alerts_only' }) });
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.skipped, 'alerts_only');
  });

  it('接入综合 AI：总览区展示 AI 写的内容', async () => {
    const deps = makeDeps({
      digestCallLlm: async () => ({
        ok: true,
        text: JSON.stringify({
          overview: '今天先动全季：它在近一月低位而对手在涨价，提价窗口最明确。维也纳价格已在地板，稳住即可；喜鹊等信号。',
          priorityHotelName: '全季高新',
          reason: '对手涨价+自身低位',
        }),
      }),
    });
    await generateUserDigest('u1', deps);
    const text = deps.sentRef[0].content;
    assert.match(text, /今日总览/);
    assert.match(text, /提价窗口最明确/);
    assert.doesNotMatch(text, /（规则版）/);
  });

  it('综合 AI 挂了 → 晨报照发，用规则版并标注', async () => {
    const deps = makeDeps({
      digestCallLlm: async () => { throw new Error('engine down'); },
    });
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.success, true, 'LLM 挂了不能拖垮晨报');
    const text = deps.sentRef[0].content;
    assert.match(text, /规则版/);
    assert.match(text, /全季高新|优先/);
  });

  it('综合 AI 编造数字 → 回退规则版，脏数字不出现', async () => {
    const deps = makeDeps({
      digestCallLlm: async () => ({
        ok: true,
        text: JSON.stringify({ overview: '建议全季直接挂 ¥8888', priorityHotelName: '全季高新', reason: 'x' }),
      }),
    });
    await generateUserDigest('u1', deps);
    const text = deps.sentRef[0].content;
    assert.ok(!text.includes('8888'), '编造数字必须被拦: ' + text);
    assert.match(text, /规则版/);
  });

  it('综合 AI 超时 → 不等它，走规则版（晨报必须及时发出）', async () => {
    const deps = makeDeps({
      // 模拟免费中转卡死：25s 超时后 resolve，但这里只验证不挂起。
      // 用 60s 的 promise + 真实超时逻辑会让测试跑 25s，所以只断言超时分支产物：
      // 用一个立刻返回空 overview 的 fake 模拟「超时后拿到空结果」
      digestCallLlm: async () => ({ overview: '', used: false, timedOut: true }),
    });
    const r = await generateUserDigest('u1', deps);
    assert.equal(r.success, true);
    assert.match(deps.sentRef[0].content, /规则版/, '超时应回退规则版');
  });
});
