import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_PLAN_DEFINITIONS, mergePlanDefinition } from '../src/services/entitlements.mjs';
import { normalizeCompetitorRows } from '../src/services/nearbyContext.mjs';

// 竞争圈上限套餐化：competitorLimit 字段默认 3，按套餐可调，四条链路按 limit 截断
describe('competitor limit plan field', () => {
  it('all default plans carry competitorLimit', () => {
    for (const plan of DEFAULT_PLAN_DEFINITIONS) {
      assert.equal(Number.isInteger(plan.competitorLimit), true, `${plan.code} 缺少整数 competitorLimit`);
      assert.ok(plan.competitorLimit >= 1, `${plan.code} competitorLimit 必须>=1`);
    }
    const free = DEFAULT_PLAN_DEFINITIONS.find((p) => p.code === 'free');
    assert.equal(free.competitorLimit, 3);
    // 2026-10-08 套餐重设计：free 3 / pro 5 / enterprise(连锁版) 10
    assert.equal(DEFAULT_PLAN_DEFINITIONS.find((p) => p.code === 'pro').competitorLimit, 5);
    assert.equal(DEFAULT_PLAN_DEFINITIONS.find((p) => p.code === 'enterprise').competitorLimit, 10);
  });

  it('mergePlanDefinition passes through saved competitorLimit and falls back to pro default 5', () => {
    const base = DEFAULT_PLAN_DEFINITIONS.find((p) => p.code === 'pro');
    // 后台保存过 5 → 透传 5
    assert.equal(mergePlanDefinition(base, { competitorLimit: 5 }).competitorLimit, 5);
    // 旧结构无字段 → pro 新默认 5（存量数据兼容，无需迁移）
    assert.equal(mergePlanDefinition(base, {}).competitorLimit, 5);
    // 非法值 → 回退默认
    assert.equal(mergePlanDefinition(base, { competitorLimit: 'x' }).competitorLimit, 5);
    assert.equal(mergePlanDefinition(base, { competitorLimit: 0 }).competitorLimit, 5);
    // 小数取整
    assert.equal(mergePlanDefinition(base, { competitorLimit: 4.7 }).competitorLimit, 4);
  });

  it('normalizeCompetitorRows truncates by limit and defaults to 3', () => {
    const rows = [1, 2, 3, 4, 5].map((i) => ({ hotelId: `H${i}`, name: `酒店${i}`, providerId: 'jinjiang', distance: i * 100 }));
    // 缺省 3
    assert.equal(normalizeCompetitorRows(rows).length, 3);
    // 显式 5
    assert.equal(normalizeCompetitorRows(rows, 5).length, 5);
    // 2
    assert.equal(normalizeCompetitorRows(rows, 2).length, 2);
  });

  it('scrape and routes read limit from entitlements instead of hardcoded 3', () => {
    const scrapeSource = readFileSync(new URL('../src/services/scrapeService.mjs', import.meta.url), 'utf8');
    const hotelsSource = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');
    // P0-4:四道门抽 src/services/competitorGuard.mjs,路由与 aibot 共享;超限文案随门控迁入 guard
    const guardSource = readFileSync(new URL('../src/services/competitorGuard.mjs', import.meta.url), 'utf8');
    // 采集链路不再硬编码 slice(0, 3) 截断竞对
    assert.equal(/nearby[\s\S]{0,200}slice\(0, 3\)/.test(scrapeSource), false);
    // PUT 调共享门控 + 套餐上限校验存活
    assert.ok(hotelsSource.includes('validateCompetitorChange'), 'PUT 未调共享门控 competitorGuard');
    assert.ok(guardSource.includes('competitorLimit'), 'guard 未使用 competitorLimit');
    assert.ok(guardSource.includes('竞争圈酒店数量超出当前套餐上限'), 'PUT 缺少超限报错');
  });
});
