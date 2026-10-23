// H5 引擎统一（2026-10-19）：H5 的 range 建议从旧引擎（buildRangeAdviceCore）
// 切到新价格信号引擎（buildAiAdvice），两端同一套决策口径。
// H5 展示层依赖的 futureSoldOutAvg/futureStockAvg 继续保留（旧库存款字段，兼容）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('H5 建议引擎统一', () => {
  it('aiAdvice 路由使用 buildAiAdvice 而非旧 buildRangeAdviceCore 生成主建议', () => {
    const src = readSrc('../src/routes/aiAdvice.mjs');
    assert.match(src, /buildAiAdvice/, 'aiAdvice 应接入新引擎 buildAiAdvice');
  });

  it('H5 路径查询 7 天 records + 45 天 history（新信号需要长历史）', () => {
    const src = readSrc('../src/routes/aiAdvice.mjs');
    // 7 天窗口（近 7 天语义）+ 45 天窗口（长历史信号）
    assert.match(src, /subtract\(6, 'day'\)|subtract\(6, ?"day"\)/, '应有 7 天窗口查询');
    assert.match(src, /subtract\(44, 'day'\)|subtract\(44, ?"day"\)/, '应有 45 天窗口查询');
  });

  it('保留 H5 展示层依赖的远期库存字段（futureSoldOutAvg/futureStockAvg）', () => {
    const src = readSrc('../src/routes/aiAdvice.mjs');
    assert.match(src, /futureSoldOutAvg/, 'futureSoldOutAvg 仍应可用（H5 卡片依赖）');
    assert.match(src, /futureStockAvg/, 'futureStockAvg 仍应可用（H5 卡片依赖）');
  });

  it('新引擎输出带新信号字段（selfPercentile/marketTemp）供 H5 使用', () => {
    const src = readSrc('../src/services/scrapeService.mjs');
    assert.match(src, /selfPercentile/, '新引擎 basis 应含 selfPercentile');
    assert.match(src, /marketTemp/, '新引擎 basis 应含 marketTemp');
  });
});
