import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// v2 M5+M6：Admin 完成度收尾 + 旧页面清扫，决策记录见
// docs/superpowers/specs/2026-09-26-v2-m5-m6-admin-cleanup-design.md
// 背景：M4 运行时验证发现同一 hotelId 的 ScrapeRecord 有两种形态——
// 主采形态（nearby 非空 / futurePrices 非空 / 带 raw，任一成立）与
// 竞对/残缺形态（竞对补采同日 upsert 留下空数组）。用户侧读侧已容错
//（isMainFormRecord），本里程碑补齐 admin 侧同源缺陷。

describe('v2 M5 admin monitors aggregation main-form tolerance', () => {
  test('admin monitors aggregation filters main-form records', () => {
    const src = read('../src/routes/admin/monitors.mjs');
    // /monitors 的 latestRecords 聚合必须带主形态条件（防竞对形态价当最新价）
    const aggIdx = src.indexOf('latestRecords');
    assert.ok(aggIdx > 0, '存在 latestRecords 聚合');
    // 主形态三条件：nearby 非空 / futurePrices 非空 / raw 存在
    assert.ok(src.includes('nearby'), '聚合需引用 nearby 字段');
    assert.ok(src.includes('futurePrices'), '聚合需引用 futurePrices 字段');
    assert.ok(src.includes('raw'), '聚合需引用 raw 字段');
    assert.ok(src.includes('$ne: []'), '空数组不算主形态（$ne: []）');
  });

  test('admin monitor detail latest record picks main-form', async () => {
    const src = read('../src/routes/admin/monitors.mjs');
    // detail 接口的 latestRecord 选取必须用主形态判定（isMainFormRecord 或等价实现）
    const detailIdx = src.indexOf("router.get('/monitors/:hotelId/detail'");
    assert.ok(detailIdx > 0, 'detail 接口存在');
    const detailBlock = src.slice(detailIdx, detailIdx + 6000);
    assert.ok(
      detailBlock.includes('isMainFormRecord') || (detailBlock.includes('$or') && detailBlock.includes('raw')),
      'latestRecord 选取需主形态判定（isMainFormRecord 或等价 $or）'
    );
  });

  test('monitors detail keeps full record list for admin inspection', () => {
    const src = read('../src/routes/admin/monitors.mjs');
    // 管理员看原始序列：records 列表保留全量（不过滤），仅 latestRecord 选取时容错
    const detailIdx = src.indexOf("router.get('/monitors/:hotelId/detail'");
    const detailBlock = src.slice(detailIdx, detailIdx + 6000);
    assert.ok(detailBlock.includes('records: records.map'), 'records 列表仍全量返回（管理员看原始序列）');
  });
});

describe('v2 M5 dashboard provider health rendering', () => {
  test('dashboard renders provider health column', () => {
    const src = read('../../admin/src/views/Dashboard.vue');
    assert.ok(src.includes('successRate'), '集团拆分需渲染采集成功率');
    assert.ok(src.includes('failedCount') || src.includes('topErrors'), '需渲染失败计数或 top 错误');
  });
});

describe('v2 M6 dead page cleanup', () => {
  test('h5 dead pages removed and reports route redirects', () => {
    const routerSrc = read('../../frontend-h5/src/router/index.ts');
    assert.ok(!routerSrc.includes("name: 'Reports'"), 'Reports 命名路由应删除（改重定向）');
    assert.ok(/path:\s*'\/reports',\s*redirect/.test(routerSrc), '/reports 应重定向 /hotel');
    assert.ok(!existsSync(new URL('../../frontend-h5/src/pages/Reports.vue', import.meta.url)), 'Reports.vue 死页应删除');
    assert.ok(!existsSync(new URL('../../frontend-h5/src/pages/More.vue', import.meta.url)), 'More.vue 孤儿组件应删除');
    assert.ok(!existsSync(new URL('../../frontend-h5/src/services/reports.ts', import.meta.url)), 'reports.ts 死服务应删除');
  });
});

describe('v2 M5 admin unified auth guard contract', () => {
  test('admin routes guarded by unified requireAdmin before sub routers', () => {
    const src = read('../src/routes/admin.mjs');
    assert.ok(src.includes('router.use(authenticate, requireAdmin)'), '统一认证门槛必须存在');
    const guardIdx = src.indexOf('router.use(authenticate, requireAdmin)');
    const firstRouterIdx = src.search(/router\.(get|post|patch|put|delete|use\(create)/);
    assert.ok(guardIdx > 0 && (firstRouterIdx > guardIdx || src.indexOf('createAdminAccessRouter()', guardIdx) > guardIdx), '门槛必须先于业务路由挂载');
  });
});
