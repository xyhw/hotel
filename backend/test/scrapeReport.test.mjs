// 采集播报与 AI 日报:契约测试
// 重点守护:频率三档语义、通道优先级、内容构建、日报门控(14:00 + 当天一次)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  SCRAPE_NOTIFY_MODES,
  shanghaiHour,
  shanghaiDayStart,
  buildScrapeReportContent,
  resolveReportChannel,
  fireScrapeReport,
} from '../src/services/scrapeReportService.mjs';
import { buildDailyReportContent, generateDailyReport } from '../src/services/aiDailyReportService.mjs';
import User from '../src/models/User.mjs';

describe('采集播报:频率档位', () => {
  it('三档枚举与 User 模型一致', () => {
    assert.deepEqual(SCRAPE_NOTIFY_MODES, ['every', 'daily', 'alerts_only']);
    const path = User.schema.path('scrapeNotifyMode');
    assert.ok(path, 'User 模型缺少 scrapeNotifyMode 字段');
    assert.deepEqual(path.enumValues, ['every', 'daily', 'alerts_only']);
    assert.equal(path.defaultValue, 'every');
  });

  it('alerts_only 档不播报', async () => {
    const deps = {
      findUser: async () => ({ _id: 'u1', scrapeNotifyMode: 'alerts_only', isActive: true }),
    };
    const r = await fireScrapeReport('u1', 'h1', deps);
    assert.equal(r.skipped, 'alerts_only');
  });

  it('daily 档不在每次采集时播报', async () => {
    const deps = {
      findUser: async () => ({ _id: 'u1', scrapeNotifyMode: 'daily', isActive: true }),
    };
    const r = await fireScrapeReport('u1', 'h1', deps);
    assert.equal(r.skipped, 'daily_mode');
  });

  it('无可用通道时跳过', async () => {
    const deps = {
      findUser: async () => ({ _id: 'u1', scrapeNotifyMode: 'every', isActive: true }),
      findActiveBindingByHotel: async () => null,
    };
    const r = await fireScrapeReport('u1', 'h1', deps);
    assert.equal(r.skipped, 'no_channel');
  });
});

describe('采集播报:通道优先级', () => {
  it('优先取群绑定 webhook', async () => {
    const user = { _id: 'u1', wecomBotKey: 'user-key' };
    const deps = {
      findActiveBindingByHotel: async () => ({ webhookKey: 'binding-key', hotelName: '某店', bot: { name: 'B' } }),
    };
    const ch = await resolveReportChannel(user, 'h1', deps);
    assert.equal(ch.kind, 'binding');
    assert.equal(ch.key, 'binding-key');
  });

  it('无边绑定回落到用户级 key', async () => {
    const user = { _id: 'u1', wecomBotKey: 'user-key', wecomMentionMobile: '13800000000' };
    const deps = { findActiveBindingByHotel: async () => null };
    const ch = await resolveReportChannel(user, 'h1', deps);
    assert.equal(ch.kind, 'user');
    assert.equal(ch.key, 'user-key');
    assert.deepEqual(ch.mobileList, ['13800000000']);
  });

  it('两者都无返回 null', async () => {
    const user = { _id: 'u1' };
    const deps = { findActiveBindingByHotel: async () => null };
    assert.equal(await resolveReportChannel(user, 'h1', deps), null);
  });
});

describe('采集播报:内容构建', () => {
  it('包含本店房价、涨跌标记与竞对比较', () => {
    const content = buildScrapeReportContent({
      hotelName: '测试酒店',
      date: '2026-10-02 14:30',
      record: {
        minPrice: 300,
        avgPrice: 350,
        maxPrice: 480,
        soldOutRate: 25,
        rooms: [{ name: '大床房', status: '紧张', stock: 2 }],
        nearby: [
          { name: '竞对A', minPrice: 280 },
          { name: '竞对B', minPrice: 330 },
        ],
      },
      prevRecord: { minPrice: 280, soldOutRate: 20 },
      monitor: { competitorHotels: [{ hotelId: 'c1' }] },
    });
    assert.match(content, /测试酒店/);
    assert.match(content, /最低 ¥300/);
    assert.match(content, /↑/); // 300 vs 280 上涨
    assert.match(content, /竞对比较/);
    assert.match(content, /竞对A/);
    assert.match(content, /紧张房型/);
    assert.match(content, /需要 AI 定价建议/); // 尾附推荐
  });

  it('日报链接存在时替换尾附文案', () => {
    const content = buildScrapeReportContent({
      hotelName: 'H',
      date: 'd',
      record: { minPrice: 100 },
      dailyAdviceLine: '今日建议：小幅上调',
    });
    assert.match(content, /今日建议：小幅上调/);
    assert.doesNotMatch(content, /需要 AI 定价建议/);
  });
});

describe('AI 日报:门控', () => {
  it('14:00 前不生成', async () => {
    const deps = {
      findUser: async () => ({ _id: 'u1', isActive: true, plan: 'pro' }),
      now: () => new Date('2026-10-02T01:00:00.000Z'), // 北京 09:00
    };
    const r = await generateDailyReport('u1', 'h1', deps);
    assert.equal(r.skipped, 'before_14');
  });

  it('当天已推过则跳过', async () => {
    const deps = {
      findUser: async () => ({ _id: 'u1', isActive: true, plan: 'pro' }),
      now: () => new Date('2026-10-02T07:00:00.000Z'), // 北京 15:00
      countTodayPush: async () => 1,
    };
    const r = await generateDailyReport('u1', 'h1', deps);
    assert.equal(r.skipped, 'already_pushed_today');
  });

  it('无通道时跳过(不白跑 LLM)', async () => {
    const deps = {
      findUser: async () => ({ _id: 'u1', isActive: true, plan: 'pro' }),
      now: () => new Date('2026-10-02T07:00:00.000Z'),
      countTodayPush: async () => 0,
      findActiveBindingByHotel: async () => null,
    };
    const r = await generateDailyReport('u1', 'h1', deps);
    assert.equal(r.skipped, 'no_channel');
  });
});

describe('AI 日报:内容构建', () => {
  it('包含大盘与建议动作', () => {
    const content = buildDailyReportContent({
      hotelName: '测试酒店',
      date: '2026-10-02 14:30',
      detail: { today: { minPrice: 300, avgPrice: 350, maxPrice: 480, soldOutRate: 25 } },
      advice: { core: { verdict: '建议小幅上调', actions: ['大床房 +20', '标间维持'], reason: '周边竞对已涨价' } },
    });
    assert.match(content, /AI 定价日报/);
    assert.match(content, /建议小幅上调/);
    assert.match(content, /大床房 \+20/);
    assert.match(content, /周边竞对已涨价/);
  });
});

describe('时区工具', () => {
  it('shanghaiHour 正确换算 UTC+8', () => {
    assert.equal(shanghaiHour(new Date('2026-10-02T06:00:00.000Z')), 14);
    assert.equal(shanghaiHour(new Date('2026-10-02T01:00:00.000Z')), 9);
  });

  it('shanghaiDayStart 返回当天北京 0 点', () => {
    const d = shanghaiDayStart(new Date('2026-10-02T06:00:00.000Z'));
    assert.equal(d.toISOString(), '2026-10-01T16:00:00.000Z');
  });
});
