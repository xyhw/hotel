// AI 建议输出校验（2026-10-19）：把「禁止编造数字」从提示词里的口头约束变成事后硬校验。
// 设计要点：LLM 会做合理推算（254 × 1.03 = 262），所以不能要求数字精确出现在输入里；
// 用「与输入全部数字的最小相对距离」分档：>20% 判编造（硬拦截），5-20% 记 warning。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  collectNumbers,
  extractAdviceNumbers,
  checkGrounding,
  checkLength,
  checkBannedTerms,
  runAdviceGuards,
  hasAdvicePayload,
  DEFAULT_LENGTH_LIMITS,
} from '../src/services/adviceGuards.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

const PAYLOAD = {
  basis: { nearbyAvg: 250, selfPercentile: 12, marketTrendPct: -2.2 },
  sampleCount: 45,
  actionData: { direction: 'up', adjustPercent: 3 },
  priceSignals: { todayPrice: 254, competitorRank: 2, undercutCount: 3 },
};

describe('runAdviceGuards：执行清单 steps 硬校验', () => {
  const payload = {
    basis: { nearbyAvg: 250 },
    priceSignals: { todayPrice: 254 },
    rooms: [{ name: '标准大床房', minPrice: 254 }, { name: '豪华套房', minPrice: 388 }],
  };

  it('steps 目标价可在输入价格附近合理推算时通过', () => {
    const merged = {
      summary: '稳价观察',
      actionData: {
        direction: 'up',
        steps: [{ room: '标准大床房', action: '提价', targetPrice: 262, condition: '剩 1 间时执行' }],
      },
    };
    const r = runAdviceGuards(merged, payload, { lengthLimits: DEFAULT_LENGTH_LIMITS });
    assert.equal(r.ok, true, JSON.stringify(r.violations));
  });

  it('steps 目标价编造（远离所有输入价格）时阻断', () => {
    const merged = {
      summary: '稳价观察',
      actionData: {
        direction: 'up',
        steps: [{ room: '标准大床房', action: '提价', targetPrice: 899, condition: '' }],
      },
    };
    const r = runAdviceGuards(merged, payload, { lengthLimits: DEFAULT_LENGTH_LIMITS });
    assert.equal(r.ok, false);
    assert.ok(r.violations.some(v => v.type === 'grounding' && v.field === 'steps'), JSON.stringify(r.violations));
  });

  it('steps 房型名不在本店房型列表时阻断', () => {
    const merged = {
      summary: '稳价观察',
      actionData: {
        direction: 'hold',
        steps: [{ room: '不存在的海景房', action: '不动', targetPrice: null, condition: '' }],
      },
    };
    const r = runAdviceGuards(merged, payload, { lengthLimits: DEFAULT_LENGTH_LIMITS });
    assert.equal(r.ok, false);
    assert.ok(r.violations.some(v => v.type === 'room_name' && v.field === 'steps'), JSON.stringify(r.violations));
  });

  it('未提供本店房型列表时不误拦（向后兼容旧 payload）', () => {
    const merged = {
      summary: '稳价观察',
      actionData: { direction: 'hold', steps: [{ room: '任意房型', action: '不动', targetPrice: null, condition: '' }] },
    };
    const r = runAdviceGuards(merged, { basis: { nearbyAvg: 250 } }, { lengthLimits: DEFAULT_LENGTH_LIMITS });
    assert.equal(r.ok, true, JSON.stringify(r.violations));
  });
});

describe('collectNumbers：递归收集输入数字', () => {
  it('从嵌套对象/数组里收集所有数字', () => {
    const nums = collectNumbers(PAYLOAD);
    for (const v of [250, 12, -2.2, 45, 3, 254, 2]) {
      assert.ok(nums.some(n => Math.abs(n - v) < 1e-9), `应收集到 ${v}`);
    }
  });

  it('忽略非数字与空值', () => {
    const nums = collectNumbers({ a: null, b: '12', c: undefined, d: 5, e: [null, 7] });
    assert.ok(nums.includes(5));
    assert.ok(nums.includes(7));
    assert.ok(!nums.includes(12), '字符串数字不参与 grounded 判断（避免误信）');
  });
});

describe('extractAdviceNumbers：从中文文案里抽数字', () => {
  it('抽金额/百分比/间数/天数', () => {
    const items = extractAdviceNumbers('最低价 ¥254，提价 3%，还剩 12 间房，3 天后到周末');
    const values = items.map(i => i.value);
    for (const v of [254, 3, 12]) assert.ok(values.includes(v), `应抽出 ${v}，实际 ${values}`);
  });

  it('不在文案里的数字不产生条目', () => {
    assert.deepEqual(extractAdviceNumbers('建议稳住观察'), []);
  });
});

describe('checkGrounding：数字落地校验', () => {
  it('合理推算通过（254 → 262 是 3% 提价，不算编造）', () => {
    const r = checkGrounding('建议小步上调到 ¥262 左右（+3%）', PAYLOAD);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.violations.length, 0, JSON.stringify(r.violations));
  });

  it('直接引用输入数字通过', () => {
    const r = checkGrounding('对手均价 ¥250，你的价格在近一月第 12 个百分位', PAYLOAD);
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  it('明显编造被拦下（输入价格都在 250 附近，却写 ¥888）', () => {
    const r = checkGrounding('建议直接挂 ¥888 一线', PAYLOAD);
    assert.equal(r.ok, false);
    assert.equal(r.violations.length, 1);
    assert.equal(r.violations[0].value, 888);
  });

  it('小数字（1-10 这类计数/天数）豁免，避免误杀「3 家对手」', () => {
    const r = checkGrounding('圈内 4 家对手全部比你便宜，还有 5 天到假期', PAYLOAD);
    assert.equal(r.ok, true, JSON.stringify(r.violations));
  });

  it('合理推算区间内通过（今日 254，说「调到 320」= +26% 仍在允许带）', () => {
    const r = checkGrounding('可以直接调到 ¥320 一线', PAYLOAD);
    assert.equal(r.ok, true, JSON.stringify(r.violations));
  });

  it('超出推算区间仍被拦（今日 254，说 888 = +250%）', () => {
    const r = checkGrounding('挂 ¥888', PAYLOAD);
    assert.equal(r.ok, false);
  });

  it('空输入不崩、不误判', () => {
    assert.equal(checkGrounding('建议提价 ¥262', null).ok, true);
    assert.equal(checkGrounding('', PAYLOAD).ok, true);
    assert.equal(checkGrounding(null, PAYLOAD).ok, true);
  });
});

describe('checkLength：长度上限（晨报被截断的根因）', () => {
  it('超限字段被指出', () => {
    const long = '啊'.repeat(200);
    const r = checkLength({ summary: long, action: '正常长度' }, { summary: 46, action: 160 });
    assert.equal(r.ok, false);
    assert.equal(r.violations[0].field, 'summary');
    assert.ok(r.violations[0].actual > 46);
  });

  it('未超限通过', () => {
    const r = checkLength({ summary: '短句', action: '短动作' }, { summary: 46, action: 160 });
    assert.equal(r.ok, true);
  });

  it('缺失字段不算违规', () => {
    assert.equal(checkLength({}, { summary: 46 }).ok, true);
    assert.equal(checkLength(null, { summary: 46 }).ok, true);
  });
});

describe('checkBannedTerms：行业术语黑名单', () => {
  it('命中术语被指出', () => {
    const r = checkBannedTerms('建议提升 RevPAR，优化去化节奏');
    assert.equal(r.ok, false);
    assert.ok(r.hits.includes('RevPAR'));
    assert.ok(r.hits.includes('去化'));
  });

  it('大白话通过', () => {
    assert.equal(checkBannedTerms('建议把价格提到 ¥262，看两天订单再决定').ok, true);
  });
});

describe('runAdviceGuards：汇总校验', () => {
  it('全部通过时 ok=true', () => {
    const merged = {
      summary: '你的价格在近一月低位，对手在涨价，可以小步上调到 ¥262',
      trend: '价格整体平稳',
      inventory: '还剩一些房',
      action: '建议提到 ¥262 左右试试',
      actionData: { direction: 'up', adjustPercent: 3 },
    };
    const r = runAdviceGuards(merged, PAYLOAD);
    assert.equal(r.ok, true, JSON.stringify(r.violations));
  });

  it('编造数字时 ok=false 且指出字段', () => {
    const merged = {
      summary: '建议挂 ¥8888',
      trend: 't', inventory: 'i', action: 'a',
      actionData: { direction: 'up' },
    };
    const r = runAdviceGuards(merged, PAYLOAD);
    assert.equal(r.ok, false);
    assert.ok(r.violations.some(v => v.type === 'grounding'));
  });

  it('非法方向被指出', () => {
    const merged = {
      summary: 's', trend: 't', inventory: 'i', action: 'a',
      actionData: { direction: 'raise_much' },
    };
    const r = runAdviceGuards(merged, PAYLOAD);
    assert.equal(r.ok, false);
    assert.ok(r.violations.some(v => v.type === 'direction'));
  });

  it('长度超限只记 warning，不作废整条建议（展示层能截断）', () => {
    const merged = {
      summary: '啊'.repeat(120),
      trend: 't', inventory: 'i', action: 'a',
      actionData: { direction: 'up' },
    };
    const r = runAdviceGuards(merged, PAYLOAD);
    assert.equal(r.ok, true, '长度不应阻断');
    assert.ok(r.warnings.some(w => w.type === 'length' && w.field === 'summary'));
  });
});

describe('hasAdvicePayload：LLM 输出结构校验（空壳 JSON 不算成功）', () => {
  // 背景：思考型模型（如 qwen3.8）会先输出推理文本再给答案，HTTP 成功但 JSON 里
  // 可能是空对象/残缺结构。不校验的话会污染缓存、虚耗配额、复盘统计失真。
  it('空对象不算有效输出', () => {
    assert.equal(hasAdvicePayload({}), false);
  });

  it('null/非对象不算', () => {
    assert.equal(hasAdvicePayload(null), false);
    assert.equal(hasAdvicePayload(undefined), false);
    assert.equal(hasAdvicePayload('string'), false);
    assert.equal(hasAdvicePayload([]), false);
  });

  it('至少一个文案字段非空才算（summary/trend/inventory/action）', () => {
    assert.equal(hasAdvicePayload({ summary: '今天可以提价' }), true);
    assert.equal(hasAdvicePayload({ action: '提到 262' }), true);
    assert.equal(hasAdvicePayload({ trend: '市场在回暖' }), true);
  });

  it('空字符串字段不算有效', () => {
    assert.equal(hasAdvicePayload({ summary: '', trend: '  ' }), false);
  });

  it('只有 actionData 也算（结构完整就有价值）', () => {
    assert.equal(hasAdvicePayload({ actionData: { direction: 'up', adjustPercent: 3 } }), true);
    assert.equal(hasAdvicePayload({ actionData: {} }), false);
  });

  it('混入无关字段但没有四段文案不算', () => {
    assert.equal(hasAdvicePayload({ status: 'ok', msg: 'done' }), false);
  });

  it('aiAdviceLlm 已接入结构校验（空壳 JSON 走 invalid_llm_json 回退）', () => {
    const src = readSrc('../src/services/aiAdviceLlm.mjs');
    assert.match(src, /hasAdvicePayload\(parsed\)/, '应校验 parsed 的结构可用性');
  });
});
