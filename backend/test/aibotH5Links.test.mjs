// 飞书机器人「链接版/纯文字版」双里程碑（2026-10-26 用户拍板：加链接与不加链接
// 两个版本随时可回滚）。
//
// 双保险回滚机制：
// ① 运行时开关 env AIBOT_H5_LINKS（默认 1=链接版；0/false/off=纯文字版），
//    改 env + pm2 restart hotelradar-aibot 即回退，秒级、无需发版；
// ② git 里程碑 tag：aibot-v1-plain（纯文字基线 d8bf2a2）/ aibot-v2-links（链接版）。
//
// 开关只管「业务详情深链」（建议/告警/竞对/概览/携程绑定状态），
// 免密登录链接（d8bf2a2）是独立功能不受此开关影响。
// 约束：每条回执 ≤1 个链接——回执已含链接（如携程死态提示）时不再追加。
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  isH5LinksEnabled,
  buildH5DeepLink,
  appendH5Link,
  appendIntentDetailLink,
  __resetH5LinksCacheForTest,
} from '../src/aibot/h5Links.mjs';
import { handleSingleChat, __resetSingleSessionForTest } from '../src/aibot/commandRouter.mjs';

const routerSource = readFileSync(new URL('../src/aibot/commandRouter.mjs', import.meta.url), 'utf8');

const saveEnv = {};
const ENV_KEYS = ['AIBOT_H5_LINKS', 'H5_BASE_URL'];
beforeEach(() => {
  for (const k of ENV_KEYS) saveEnv[k] = process.env[k];
  delete process.env.AIBOT_H5_LINKS;
  process.env.H5_BASE_URL = 'https://hotelclaw.zhuojing.cc';
  __resetH5LinksCacheForTest();
  __resetSingleSessionForTest();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saveEnv[k] === undefined) delete process.env[k];
    else process.env[k] = saveEnv[k];
  }
  __resetH5LinksCacheForTest();
});

const FRAME_SINGLE = (content, fromUserid = 'fs-link-1') => ({
  botId: 'bot-1',
  platform: 'feishu',
  feishuChatId: 'oc_link_test',
  event: 'message.text',
  frame: {
    body: {
      msgid: 'm1',
      chattype: 'single',
      from: { userid: fromUserid },
      msgtype: 'text',
      text: { content },
    },
    headers: { req_id: 'req-1' },
  },
});

const mkDeps = (over = {}) => ({
  findIdentity: async () => ({ status: 'active', userId: 'u1' }),
  findPendingIdentityByCode: async () => null,
  listUserHotels: async () => [{ hotelId: 'h1', hotelName: '测试酒店', providerId: 'huazhu' }],
  getAdvice: async () => ({ summary: '建议提价至 ¥320', generatedAt: '2026-10-26T10:00:00Z' }),
  getAdviceScorecard: async () => null,
  getRecentAlerts: async () => [
    { severity: 'high', title: '测试酒店 · 价格异动', sentAt: '2026-10-26T09:00:00Z' },
  ],
  getOverview: async () => null,
  getTodayPrice: async () => null,
  getFuturePrices: async () => null,
  getCompetitorCompare: async () => null,
  getCtripSessionStatus: async () => ({ status: 'active' }),
  now: () => new Date('2026-10-26T12:00:00Z'),
  ...over,
});

const linkCount = (s) => (String(s).match(/\]\(https?:\/\//g) || []).length;

describe('链接开关 AIBOT_H5_LINKS', () => {
  it('默认开启（未设置 env）', () => {
    assert.equal(isH5LinksEnabled(), true);
  });
  it('0/false/off 关闭；1/true/任意真值开启', () => {
    for (const v of ['0', 'false', 'off', 'OFF', 'False']) {
      process.env.AIBOT_H5_LINKS = v;
      assert.equal(isH5LinksEnabled(), false, `AIBOT_H5_LINKS=${v} 应关闭`);
    }
    for (const v of ['1', 'true', 'on']) {
      process.env.AIBOT_H5_LINKS = v;
      assert.equal(isH5LinksEnabled(), true, `AIBOT_H5_LINKS=${v} 应开启`);
    }
  });
});

describe('深链构造与追加', () => {
  it('buildH5DeepLink 拼接 H5 域名', async () => {
    assert.equal(await buildH5DeepLink('/decision/ai/h1'), 'https://hotelclaw.zhuojing.cc/decision/ai/h1');
  });

  it('appendH5Link：开启追加 markdown 超链；关闭原样返回', async () => {
    const out = await appendH5Link('正文', { label: '查看完整建议报告', path: '/decision/ai/h1' });
    assert.match(out, /^正文\n\n👉 \[查看完整建议报告\]\(https:\/\/hotelclaw\.zhuojing\.cc\/decision\/ai\/h1\)$/);
    process.env.AIBOT_H5_LINKS = '0';
    __resetH5LinksCacheForTest();
    const out2 = await appendH5Link('正文', { label: 'x', path: '/decision/ai/h1' });
    assert.equal(out2, '正文', '开关关闭须原样返回');
  });

  it('appendH5Link：回执已含链接时不重复追加（≤1 链接约束）', async () => {
    const withLink = '正文\n\n👉 [已有链接](https://a.com/x)';
    const out = await appendH5Link(withLink, { label: 'y', path: '/circle' });
    assert.equal(linkCount(out), 1);
  });

  it('意图映射：advice/advice_review→决策详情；alerts→/decision；competitor→/circle；overview→门店工作台；其余 null', () => {
    assert.deepEqual(appendIntentDetailLink._map('advice', { hotelId: 'h1' }), { path: '/decision/ai/h1', label: '查看完整建议报告' });
    assert.deepEqual(appendIntentDetailLink._map('advice_review', { hotelId: 'h1' }), { path: '/decision/ai/h1', label: '查看完整建议报告' });
    assert.deepEqual(appendIntentDetailLink._map('alerts', { hotelId: 'h1' }), { path: '/decision', label: '去处理告警' });
    assert.deepEqual(appendIntentDetailLink._map('competitor', { hotelId: 'h1' }), { path: '/circle', label: '查看竞争圈地图' });
    assert.deepEqual(appendIntentDetailLink._map('overview', { hotelId: 'h1' }), { path: '/hotel', query: { h: 'h1' }, label: '查看门店工作台' });
    assert.equal(appendIntentDetailLink._map('price', { hotelId: 'h1' }), null);
    assert.equal(appendIntentDetailLink._map('unknown', { hotelId: 'h1' }), null);
  });
});

describe('单聊回执链接化（链接版默认）', () => {
  it('「建议」回执尾含完整建议报告链接', async () => {
    const out = await handleSingleChat(FRAME_SINGLE('建议'), mkDeps());
    assert.match(out.content, /👉 \[查看完整建议报告\]\(https:\/\/hotelclaw\.zhuojing\.cc\/decision\/ai\/h1\)/);
  });

  it('「告警」有数据回执含「去处理告警」链接；无告警则不加', async () => {
    const out = await handleSingleChat(FRAME_SINGLE('告警'), mkDeps());
    assert.match(out.content, /👉 \[去处理告警\]\(https:\/\/hotelclaw\.zhuojing\.cc\/decision\)/);

    __resetSingleSessionForTest();
    const out2 = await handleSingleChat(FRAME_SINGLE('告警'), mkDeps({
      getRecentAlerts: async () => [],
    }));
    assert.doesNotMatch(out2.content, /去处理告警/, '「最近无告警」不该带处理链接');
  });

  it('「竞对」回执含竞争圈地图链接', async () => {
    const deps = mkDeps({ getCompetitorCompare: async () => ({ rows: [{ mine: 310, hotelName: '对面全季', minPrice: 299 }] }) });
    const out = await handleSingleChat(FRAME_SINGLE('竞对'), deps);
    assert.match(out.content, /👉 \[查看竞争圈地图\]\(https:\/\/hotelclaw\.zhuojing\.cc\/circle\)/);
  });

  it('「概览」回执含门店工作台链接（/hotel?h=hotelId）', async () => {
    const deps = mkDeps({ getOverview: async () => ({ minPrice: 310, roomCount: 12 }) });
    const out = await handleSingleChat(FRAME_SINGLE('概览'), deps);
    assert.match(out.content, /👉 \[查看门店工作台\]\(https:\/\/hotelclaw\.zhuojing\.cc\/hotel\?h=h1\)/);
  });

  it('携程死态提示含绑定页链接，且同回执链接数 ≤1', async () => {
    // 携程店 hotelId 形如 ctrip:xxx（isCtripHotelId 门控）
    const deps = mkDeps({
      listUserHotels: async () => [{ hotelId: 'ctrip:132615689', hotelName: '测试酒店', providerId: 'ctrip' }],
      getCtripSessionStatus: async () => ({ status: 'expired' }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('建议'), deps);
    assert.match(out.content, /查看绑定状态/, '携程死态提示须带绑定页链接');
    assert.match(out.content, /ctrip-binding/);
    assert.equal(linkCount(out.content), 1, `死态提示已有链接时，详情链接须被 ≤1 约束跳过`);
    assert.doesNotMatch(out.content, /decision\/ai/, 'advice 链接不应与绑定链接并存');
  });

  it('开关关闭 → 全部回执回退纯文字版（零链接）', async () => {
    process.env.AIBOT_H5_LINKS = '0';
    __resetH5LinksCacheForTest();
    for (const text of ['建议', '告警', '竞对', '概览']) {
      __resetSingleSessionForTest();
      const out = await handleSingleChat(FRAME_SINGLE(text), mkDeps());
      assert.equal(linkCount(out.content), 0, `「${text}」关闭开关后不应有链接`);
    }
  });
});

describe('接入完整性（源码契约）', () => {
  it('群聊 switch 与单聊出口均接入 appendIntentDetailLink', () => {
    const calls = (routerSource.match(/appendIntentDetailLink\(/g) || []).length;
    assert.ok(calls >= 6, `群聊(overview/advice/advice_review/competitor/alerts)+单聊出口 共应 ≥6 处调用，实际 ${calls}`);
    assert.match(routerSource, /from '\.\/h5Links\.mjs'/, 'commandRouter 须引用 h5Links 模块');
  });
});
