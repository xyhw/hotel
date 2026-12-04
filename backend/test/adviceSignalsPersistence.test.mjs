// backend/test/adviceSignalsPersistence.test.mjs
// TDD：修复「AI 建议信号失血」——六步决策法所需的信号必须能落库、且实时路径能复用
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const schemaSrc = readFileSync(new URL('../src/models/ScrapeRecord.mjs', import.meta.url), 'utf8');
const monitorSrc = readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8');

describe('AI建议信号落库与复用契约', () => {
  it('ScrapeRecord.pointAdvice schema 必须能存下六步决策所需的全部信号（否则 Mongoose 静默剥离）', () => {
    const required = ['priceSignals', 'historicalPatterns', 'competitorProfiles', 'roomTier', 'holidaySignal'];
    for (const f of required) {
      assert.match(
        schemaSrc,
        new RegExp(`${f}\\s*:\\s*\\{`),
        `pointAdvice 缺少 ${f} 字段声明 → 采集时算好的信号会被 Mongoose 静默丢弃，读库重算时 LLM 只能拿到 null`
      );
    }
  });

  it('adviceCore 提供统一信号打包函数 buildAdviceSignalsBundle（采集路径与实时路径共用）', async () => {
    const mod = await import('../src/services/adviceCore.mjs');
    assert.equal(
      typeof mod.buildAdviceSignalsBundle,
      'function',
      '必须导出 buildAdviceSignalsBundle，避免采集与实时两条链路信号口径分叉'
    );

    const bundle = mod.buildAdviceSignalsBundle({
      records: [{
        date: '2026-10-31',
        minPrice: 236,
        soldOutRate: 10,
        rooms: [{ name: '商务大床房', minPrice: 236, stock: 3 }],
        nearby: [{ name: '汉庭', minPrice: 254 }],
      }],
      rooms: [{ name: '商务大床房', minPrice: 236, stock: 3 }],
      nearby: [{ name: '汉庭', minPrice: 254 }],
      futurePrices: [{ date: '2026-11-01', minPrice: 232, rooms: [] }],
      history: [],
    });

    for (const k of ['priceSignals', 'historicalPatterns', 'competitorProfiles', 'roomTier', 'holidaySignal']) {
      assert.ok(k in bundle, `bundle 缺少 ${k}`);
    }
  });

  it('live-advice 实时路径必须补齐信号后再调 LLM（否则六步决策法无据可依）', () => {
    const block = monitorSrc.slice(
      monitorSrc.indexOf("router.post('/detail/:hotelId/live-advice'"),
      monitorSrc.indexOf("router.get('/jobs'")
    );
    assert.match(
      block,
      /buildAdviceSignalsBundle/,
      'live-advice 是用户主动触发的深度分析入口，必须补齐全量信号'
    );
  });
});
