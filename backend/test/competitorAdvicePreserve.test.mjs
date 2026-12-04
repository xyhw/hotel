// backend/test/competitorAdvicePreserve.test.mjs
// TDD：竞对补采不得覆盖主采已生成的 AI 建议
//
// 实锤时间线（2026-11-02 ctrip:132615689）：
//   05:30:29 主采落库规则版
//   05:30:47 主采路径 LLM success（luna, 18s）→ AI 版写回
//   05:31~32 竞对补采 buildAiAdvice → findByIdAndUpdate 无条件覆盖 → AI 版被抹掉
//   05:32:22 竞对路径自身 LLM quota_exhausted → 无 AI 版可写
//   结果：记录 llmMeta=null（规则版），一次成功且计了配额的 AI 调用被浪费。
//
// 修复语义：竞对补采写回前检查已有 AI 版（llmMeta.used）；
//   已有 AI 版 → 保留四段文案与 llmMeta，仅合并竞对覆盖信息（basis.competitorCoverage）；
//   无 AI 版   → 才允许写规则版。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/services/scrapeService.mjs', import.meta.url), 'utf8');

describe('竞对补采不得覆盖已有 AI 建议', () => {
  it('写回规则版前必须检查已有 AI 版（llmMeta.used）', () => {
    const idx = src.indexOf('nearby, pointAdvice: pointAdviceWithCoverage');
    assert.ok(idx > 0, '应定位到竞对补采的覆盖写回点');
    const block = src.slice(Math.max(0, idx - 1800), idx + 600);
    assert.match(
      block,
      /llmMeta\?\.used|llmMeta\.used/,
      '覆盖前必须检查 pointAdvice.llmMeta.used —— 否则主采的 AI 版会被规则版抹掉'
    );
  });

  it('已有 AI 版时：仅更新 nearby + 合并 basis.competitorCoverage，不动四段文案', () => {
    const idx = src.indexOf('nearby, pointAdvice: pointAdviceWithCoverage');
    const block = src.slice(Math.max(0, idx - 1800), idx + 900);
    assert.match(
      block,
      /'pointAdvice\.basis\.competitorCoverage'|pointAdvice\.basis\.competitorCoverage/,
      'AI 版保留时，竞对覆盖信息仍要合入 basis（signalFlip/复盘依赖）'
    );
    // AI 版分支里不允许再整体覆盖 pointAdvice
    const aiBranch = block.slice(block.indexOf('hasAiAdvice'));
    const firstSetEnd = aiBranch.indexOf('} else {');
    const aiPart = firstSetEnd > 0 ? aiBranch.slice(0, firstSetEnd) : aiBranch.slice(0, 800);
    assert.doesNotMatch(aiPart, /pointAdvice:\s*pointAdviceWithCoverage/, 'AI 版分支禁止整体覆盖 pointAdvice');
  });

  it('无 AI 版时才写规则版（正常链路保持不变）', () => {
    const idx = src.indexOf('nearby, pointAdvice: pointAdviceWithCoverage');
    const block = src.slice(Math.max(0, idx - 1800), idx + 900);
    assert.match(block, /else/, '需要 else 分支保留原有规则版写回');
  });
});
