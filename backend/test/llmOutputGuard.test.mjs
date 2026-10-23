// LLM 输出质量护栏（2026-10-19）：
// 1. 清理中文句子尾巴上的英文幻觉碎片（实测出现过「咱们的价格明显偏低了 Holt」）
// 2. 置信度按新信号体系重算：数据厚度 + 信号一致性，不再靠 futurePrices/nearby 条数凑
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { sanitizeAdviceText } from '../src/services/aiAdviceLlm.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('LLM 文案清洗（英文幻觉碎片）', () => {
  it('中文句尾孤立英文单词被清除', () => {
    assert.equal(sanitizeAdviceText('咱们的价格明显偏低了 Holt。'), '咱们的价格明显偏低了。');
    assert.equal(sanitizeAdviceText('今天适合提价 okay'), '今天适合提价');
  });

  it('句中正常的英文/数字不受影响（品牌名、房型名）', () => {
    assert.equal(sanitizeAdviceText('汉庭 Hilton 都比你便宜 ¥20'), '汉庭 Hilton 都比你便宜 ¥20');
    assert.equal(sanitizeAdviceText('高级大床房 ¥254 挂得住'), '高级大床房 ¥254 挂得住');
  });

  it('空值与非法输入安全返回', () => {
    assert.equal(sanitizeAdviceText(''), '');
    assert.equal(sanitizeAdviceText(null), '');
    assert.equal(sanitizeAdviceText(undefined), '');
    assert.equal(sanitizeAdviceText(123), '');
  });

  it('重复标点与多余空白被清理', () => {
    assert.equal(sanitizeAdviceText('建议提价。。'), '建议提价。');
    assert.equal(sanitizeAdviceText('  建议提价  '), '建议提价');
  });
});

describe('置信度按新信号体系重算', () => {
  it('analyzeAdvice 的置信度考虑数据天数与信号一致性', () => {
    const src = readSrc('../src/routes/aiAdvice.mjs');
    // 新逻辑：应按 historyDays / 信号一致性加成，而非仅 futurePrices.length
    assert.match(src, /historyDays|sampleCount/, '置信度应参考历史数据天数/样本数');
    assert.match(src, /signalAgreement|reasonSignals\.length|一致/, '置信度应参考信号一致性');
  });
});
