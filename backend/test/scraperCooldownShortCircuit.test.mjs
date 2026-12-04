// H1 华住冷却短路守护（2026-11-05 方案）：冷却命中时 fetchWithRetry 直接快速失败，省通道尝试
//
// 背景（日志实证）：hz_v2 冷却期内，main/competitor/future7d 三类 job 逐个撞冷却——
//   每个 job 都白跑 _tryChannel（含 2-4.5s 延迟 + stageErrors 组装 + 整链聚合）后才失败。
//   fetchWithRetry 内部 shouldRetry 对 cooldownHit 的整链已判不可重试，但 job 间没有短路。
// 修复：fetchWithRetry 入口预检 provider 主通道可用性——冷却命中直接抛快速失败错误
//   （不再进 fetchHotelData / retryWithBackoff），上层 job 记 failed 后下轮调度再试。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { HotelScraper } from '../src/lib/scraper.mjs';

describe('H1 华住冷却短路 fetchWithRetryFastFail', () => {
  it('主通道冷却中 → 抛 CHANNEL_COOLDOWN 快速失败，不进通道尝试', async () => {
    const scraper = new HotelScraper();
    // 模拟 hz_v2 处于冷却
    scraper._channelStates.hz_v2.cooldownUntil = Date.now() + 600_000;
    scraper._channelStates.hz_legacy.cooldownUntil = Date.now() + 600_000;

    const t0 = Date.now();
    await assert.rejects(
      () => scraper.fetchWithRetry(
        { hotelId: 'huazhu:9022911', providerId: 'huazhu', providerHotelId: '9022911', name: '测试华住店' },
        '2026-11-07', '2026-11-08', 0,
      ),
      (err) => {
        assert.equal(String(err?.code || '').toUpperCase(), 'CHANNEL_COOLDOWN');
        assert.equal(err?.cooldownHit, true, 'cooldownHit 透传给上层（scrapeQueue 观测）');
        return true;
      },
    );
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 3000, `快速失败应在 3s 内（实测 ${elapsed}ms），不再白等通道延迟`);
  });

  it('通道可用 → 不短路，正常走采集链（零回归）', async () => {
    const scraper = new HotelScraper();
    // 不注入冷却，mock fetchHotelData 返回成功数据
    scraper.fetchHotelData = async () => ({
      rooms: [{ name: '大床房', minPrice: 289, stock: 5 }],
      source: 'HUAZHU_V2',
    });
    const r = await scraper.fetchWithRetry(
      { hotelId: 'huazhu:9022911', providerId: 'huazhu', providerHotelId: '9022911', name: '测试华住店' },
      '2026-11-07', '2026-11-08', 0,
    );
    assert.equal(r.ok, true);
    assert.equal(r.data.rooms.length, 1);
  });

  it('仅主通道冷却、legacy 可用 → 不短路（让链路自然降级到 legacy）', async () => {
    const scraper = new HotelScraper();
    scraper._channelStates.hz_v2.cooldownUntil = Date.now() + 600_000;
    // hz_legacy 可用
    scraper.fetchHotelData = async () => ({
      rooms: [{ name: '大床房', minPrice: 289, stock: 5 }],
      source: 'HUAZHU_LEGACY',
    });
    const r = await scraper.fetchWithRetry(
      { hotelId: 'huazhu:9022911', providerId: 'huazhu', providerHotelId: '9022911', name: '测试华住店' },
      '2026-11-07', '2026-11-08', 0,
    );
    assert.equal(r.ok, true, '有可用通道时不短路');
  });

  it('非华住 provider 不短路（锦江/携程链路零回归）', async () => {
    const scraper = new HotelScraper();
    scraper._channelStates.jj_h5.cooldownUntil = Date.now() + 600_000;
    scraper._channelStates.jj_pc.cooldownUntil = Date.now() + 600_000;
    scraper.fetchHotelData = async () => ({
      rooms: [{ name: '大床房', minPrice: 209, stock: 3 }],
      source: 'JINJIANG_H5',
    });
    const r = await scraper.fetchWithRetry(
      { hotelId: 'JJX123', providerId: 'jinjiang', name: '测试锦江店' },
      '2026-11-07', '2026-11-08', 0,
    );
    assert.equal(r.ok, true, '锦江链路不受 H1 短路影响');
  });
});
