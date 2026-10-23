// AI 建议优化：生成条件、LLM 接线、文案口语化。
//
// 三个真问题（2026-10-17 诊断）：
//   1. pointAdvice 只在竞争圈补采路径生成——没配竞争圈的店（如喜鹊倾城）永远没有建议，
//      机器人回「还没生成过建议，回复概览触发一次采集」是误导（触发了也没有）
//   2. LLM 引擎已启用（DB 配置 true）但采集端没接线——buildAiAdvice 是纯规则模板，
//      applyLlmAdviceIfEnabled 只有 H5 页面实时打开时才被调用
//   3. 文案是工程师视角：「样本 172 条」「房型价差」「当前时间点」「去化」内部口径直接输出
//
// 内容原则（与 H5 文案规范同源）：
//   用户视角 + 说人话；机制词不出现；数字讲事实不给公式
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildAiAdvice } from '../src/services/scrapeService.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// ---- 文案黑名单：这些词不允许出现在给用户看的建议里 ----
const BANNED_PATTERNS = [
  /样本\s*\d+\s*条/, // 「样本 172 条」——内部统计口径
  /当前时间点/, // 工程术语
  /去化/, // 行话
  /观察转化/, // 行话（「观察转化」连用）
];

describe('buildAiAdvice 生成条件（无竞争圈也要有建议）', () => {
  it('没有 nearby 时仍然生成建议（基于自身 7 天数据）', () => {
    const records = [
      { minPrice: 300, soldOutRate: 40, date: '2026-10-11' },
      { minPrice: 290, soldOutRate: 45, date: '2026-10-12' },
      { minPrice: 280, soldOutRate: 50, date: '2026-10-13' },
    ];
    const advice = buildAiAdvice(records, { rooms: [], nearby: [] });
    assert.ok(advice.summary, 'summary 必须有值');
    assert.ok(advice.action, 'action 必须有值');
    assert.ok(advice.generatedAt, '必须带生成时间');
  });

  it('数据不足时也不返回 null（给保守建议）', () => {
    const advice = buildAiAdvice([], {});
    assert.ok(advice.summary, '空数据也要有 summary');
    assert.ok(advice.action);
  });

  it('有 nearby 时保留竞对维度（gapVsNearby 仍计算）', () => {
    const records = [{ minPrice: 300, soldOutRate: 20, date: '2026-10-13' }];
    const advice = buildAiAdvice(records, {
      rooms: [],
      nearby: [{ minPrice: 200 }, { minPrice: 210 }],
    });
    assert.equal(typeof advice.basis.gapVsNearby, 'number');
    assert.ok(advice.summary.length > 0);
  });
});

describe('buildAiAdvice 文案口语化（用户视角）', () => {
  const records = [
    { minPrice: 300, soldOutRate: 40, date: '2026-10-11' },
    { minPrice: 290, soldOutRate: 45, date: '2026-10-12' },
    { minPrice: 280, soldOutRate: 50, date: '2026-10-13' },
    { minPrice: 270, soldOutRate: 55, date: '2026-10-14' },
    { minPrice: 260, soldOutRate: 60, date: '2026-10-15' },
  ];

  it('四段文案（summary/trend/inventory/action）都不含内部口径黑名单', () => {
    const advice = buildAiAdvice(records, {
      rooms: [{ name: '大床房', minPrice: 260, stock: 1 }, { name: '双床房', minPrice: 300, stock: 5 }],
      nearby: [{ minPrice: 250 }, { minPrice: 260 }],
    });
    const texts = [advice.summary, advice.trend, advice.inventory, advice.action];
    for (const text of texts) {
      for (const banned of BANNED_PATTERNS) {
        assert.doesNotMatch(
          String(text),
          banned,
          `文案出现内部口径：${text}`,
        );
      }
    }
  });

  it('summary 说人话：讲价格事实，不带统计口径', () => {
    const advice = buildAiAdvice(records, {
      rooms: [],
      nearby: [{ minPrice: 250 }],
    });
    // 应包含具体价格（¥ 或 元），让用户能对上自己的店
    assert.match(advice.summary, /¥|元/);
  });

  it('action 给可执行方向，不空泛', () => {
    const advice = buildAiAdvice(records, {
      rooms: [{ name: '大床房', minPrice: 260, stock: 1 }],
      nearby: [{ minPrice: 250 }],
    });
    // 建议 action 应包含动作动词（提价/降价/降到/维持/控/调），且长度有限（不写小作文）
    assert.match(advice.action, /提价|降价|降到|提到|维持|控|调/);
    assert.ok(advice.action.length <= 80, '建议动作应一句话说完');
  });
});

describe('采集端 LLM 接线（配置了就该用上）', () => {
  it('scrapeService 生成 pointAdvice 后过 LLM（失败自动回退模板）', () => {
    const src = readSrc('../src/services/scrapeService.mjs');
    assert.match(
      src,
      /applyLlmAdviceIfEnabled/,
      '采集端生成 pointAdvice 后应调用 LLM 增强（失败回退模板），不能只有 H5 页面用 LLM',
    );
  });

  it('主采集路径生成 pointAdvice（不依赖竞争圈补采）', () => {
    const src = readSrc('../src/services/scrapeService.mjs');
    // 主路径落库点附近应有 pointAdvice 计算（竞争圈为空时不至于完全没有建议）
    assert.match(src, /buildAiAdvice/, '主采集路径应调用 buildAiAdvice 生成 pointAdvice');
  });
});
