// backend/test/adviceDualTier.test.mjs
// TDD：建议双层分流（基础版经营看板 vs AI 收益分析）+ 提示词防退化契约
//
// 防退化原则（2026-10-31 用户反馈「AI 建议不如以前」后加固）：
// 不锁版本号（允许升版），但把「六步决策厚度」「四要素」「保守原则」「L1 判据」等
// 真正决定内容质量的关键约束钉死 —— 以后再想精简提示词会直接测试失败。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routerSrc = readFileSync(new URL('../src/aibot/commandRouter.mjs', import.meta.url), 'utf8');
const promptSrc = readFileSync(new URL('../src/services/promptRegistry.mjs', import.meta.url), 'utf8');

describe('AI建议提示词防退化契约（内容级）', () => {
  const REQUIRED = [
    ['收益管理分步决策细则', '六步决策细则整段被删 → 建议会退化成泛泛而谈'],
    ['必须完整包含四要素', 'action 四要素（基调/房型金额/时效条件/对手预期）被删 → 输出变一句话'],
    ['字段独立', '字段分工约束被删 → 四段互相复读凑字数'],
    ['保守原则', '保守原则被删 → 证据不足时会硬编'],
    ['不制造无谓恐慌', 'inventory 纪律被删 → 白天卖得慢就喊降价'],
    ['远期挂价', 'trend 的远期挂价可信度要求被删'],
    ['不得当作', '竞对未采到的诚实纪律被删'],
    // L1 判据（2026-10-31 新增，杜绝「比均价低 5%」这种粗话）
    ['myBandPosition', '价格带落位判据缺失 → AI 只能说均价差'],
    ['competitorPriceBands', '竞对价格带分位数缺失 → 无法判断贵/便宜在哪个档'],
    ['below_p25', '最便宜档的处置逻辑缺失（价低没换量时应向上修正）'],
    ['competitorTrendDirection', '竞对涨跌方向判据缺失'],
    ['禁止无差别保守', '反「全盘 hold」纪律缺失 → 建议会全是保持现价'],
    ['9999', '库存占位值警告缺失 → 会把平台假数据当真实充足'],
  ];

  for (const [keyword, why] of REQUIRED) {
    it(`提示词必须保留关键约束：${keyword}`, () => {
      assert.ok(promptSrc.includes(keyword), `提示词缺少「${keyword}」→ ${why}`);
    });
  }

  it('actionData 必须声明 steps 执行清单与 watch 观察哨', () => {
    assert.match(promptSrc, /"steps"/, '必须要求结构化执行清单');
    assert.match(promptSrc, /"watch"/, '必须要求观察哨');
  });

  it('reasonSignals 必须限定为受控标签集（防模型自创英文路径）', () => {
    assert.match(promptSrc, /reasonSignals.*只允许用这些/s, '应限定 reasonSignals 取值，避免 priceSignals.marketTemp 这类硬路径污染统计');
  });
});

describe('机器人双层渲染分流契约', () => {
  it('fmtAdviceBlock 支持双版式：区分 AI 分析报告与基础经营看板', () => {
    assert.match(routerSrc, /今日经营看板|经营提示/, '基础版卡片标题应为今日经营看板/经营提示');
    assert.match(routerSrc, /AI 收益分析/, 'AI版卡片标题应为 AI 收益分析');
  });

  it('AI 版必须同时渲染 steps 清单与 action 全文（steps 存在时不得丢弃 action）', () => {
    assert.match(routerSrc, /stepLines/, 'AI 版需要结构化步骤渲染');
    assert.match(routerSrc, /stripAdvicePrefix\(a\.action\)/, 'steps 存在时仍需保留 action 全文作为兜底/补充');
  });

  it('AI 版必须展示未来预测区块（预测模型不能只算不显示）', () => {
    assert.match(routerSrc, /未来预测/, 'AI 版应有「未来预测」区块');
    assert.match(routerSrc, /forecastLines/, '应计算并渲染 forecast 行');
    assert.match(routerSrc, /followProbability/, '应渲染竞对跟进概率');
  });

  it('提示词必须要求使用 forecast，且不得编造需求预测', () => {
    assert.match(promptSrc, /预测层判读法/, '提示词应有预测层判读法章节');
    assert.match(promptSrc, /forecast\.price/, '提示词应要求使用 forecast.price');
    assert.match(promptSrc, /forecast\.demand 恒为 null/, '必须明确需求预测不可编造');
  });
});
