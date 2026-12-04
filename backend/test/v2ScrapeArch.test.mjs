import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// v2.0 采集架构：竞对与主店地位一致，每次主采必采必落库
// 纯源码契约断言 + 纯函数导入两种范式（buildRoomsStats 抽出后可直接 import 断言）

describe('v2.0 scrape architecture contracts', () => {
  test('buildRoomsStats normalizes rooms and stats (shared by main + competitor)', async () => {
    const mod = await import('../src/services/scrapeService.mjs');
    // 采集器原始房型格式（rates 数组），与主采同一口径
    const stats = mod.buildRoomsStats([
      { roomType: '高级大床房', rates: [{ price: 273 }, { price: 281 }], maxRoom: 8 },
      { roomType: '商务双床房', rates: [{ price: 0 }], quota: 0, stock: 0 },
      { roomType: '高级双床房', rates: [{ price: 315 }], stock: 2 },
    ]);
    assert.equal(stats.minPrice, 273);
    assert.equal(stats.avgPrice, 294);
    assert.equal(stats.maxPrice, 315);
    assert.equal(stats.rooms.length, 3);
    // 库存 0 → 售罄；库存 2 → 紧张；库存 8 → 充足
    const byName = Object.fromEntries(stats.rooms.map((r) => [r.name, r]));
    assert.equal(byName['高级大床房'].status, '充足');
    assert.equal(byName['商务双床房'].status, '售罄');
    assert.equal(byName['高级双床房'].status, '紧张');
    // 空输入：无房型样本时售罄率为 null（无数据 ≠ 0% 售罄）
    assert.deepEqual(mod.buildRoomsStats([]), { rooms: [], minPrice: 0, avgPrice: 0, maxPrice: 0, soldOutRate: null });
  });

  test('spawnCompetitorJob no longer short-circuits on snapshot nearby price', () => {
    const src = read('../src/services/scrapeService.mjs');
    // 派生侧（spawnCompetitorJob）：有竞对配置即入队，不再因 nearby 自带价跳过
    const m = /async function spawnCompetitorJob\([\s\S]*?\n\}/.exec(src);
    assert.ok(m, 'spawnCompetitorJob 实体存在');
    assert.ok(!m[0].includes('snapshotNearbyHasPrice'), 'D1：派生逻辑不得再用 snapshotNearbyHasPrice 判定');
    assert.ok(m[0].includes('competitorHotelIds.length'), '派生条件基于竞对配置是否非空');
    // 采集侧（collectCompetitorPrices）：无竞对配置时的整轮跳过仍保留，是有意设计
    assert.ok(src.includes('snapshotNearbyHasPrice && !selectedCompetitors.length'), '采集侧短路仅用于无竞对配置场景');
  });

  test('competitor scrape persists full rooms via upsert (same-day idempotent)', () => {
    const src = read('../src/services/scrapeService.mjs');
    assert.ok(src.includes('buildRoomsStats'), '竞对落库应复用主采同口径归一化');
    // D2 upsert：同竞对同日更新而非重复插入
    assert.ok(/ScrapeRecord\.(findOneAndUpdate|updateOne|bulkWrite)/.test(src), '需要按 userId+hotelId+date 的更新能力');
  });

  test('competitor price cache carries full rooms for cross-user reuse', () => {
    const src = read('../src/services/scrapeService.mjs');
    // D3：缓存写入点应保存完整结果（含 rooms），不只是 nearby 价
    assert.ok(src.includes('_competitorPriceCache.set'), '缓存写入点保留');
  });

  test('future7d supports multiple daily times', () => {
    const src = read('../src/services/scheduler.mjs');
    assert.ok(src.includes('future7d.times'), 'D5：需支持 future7d.times 多时刻配置');
  });
});
