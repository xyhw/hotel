// backend/test/adviceGuardsNoFalsePositive.test.mjs
// TDD：护栏误杀治理
//
// 背景（2026-10-31）：用户反馈「AI 建议不如以前」。排查发现 RangeAdviceLog 里
// 大量 status=fallback reason=guard_failed —— 护栏把「若 14:00 前订单占比低于 40%
// 则回调」这类**策略阈值百分比**当成编造数字，直接作废整条 AI 建议、退回规则版。
// 用户看到的是模板文，感知就是「AI 变笨了」。
//
// 修复原则：
//   · 百分比 → 只告警不阻断（它常是策略阈值，不是数据断言）
//   · 金额/计数 → 轻度偏差（20%~50%）告警，严重编造（>50%）才阻断
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkGrounding, runAdviceGuards } from '../src/services/adviceGuards.mjs';

const PAYLOAD = {
  rooms: [{ name: '商务大床房', minPrice: 236 }],
  basis: { soldOutAvg: 12, nearbyAvg: 251, gapVsNearby: -6 },
};

describe('护栏误杀治理', () => {
  it('策略阈值百分比（40%）不得阻断', () => {
    const g = checkGrounding('若 14:00 前订单占比低于 40% 则回调稳价', PAYLOAD);
    const blocks = g.violations.filter(v => v.severity === 'block');
    assert.equal(blocks.length, 0, `百分比阈值被误判为编造：${JSON.stringify(blocks)}`);
  });

  it('合理推算的价格（¥243，约 +3%）不得阻断', () => {
    const g = checkGrounding('建议提到 ¥243 左右', PAYLOAD);
    assert.equal(g.ok, true, `合理推算价格被拦：${JSON.stringify(g.violations)}`);
  });

  it('严重编造的价格（¥9999）必须阻断', () => {
    const g = checkGrounding('建议直接提到 ¥9999', PAYLOAD);
    assert.ok(
      g.violations.some(v => v.severity === 'block'),
      '远离所有输入价格的数量级应阻断（核心信任护栏不能丢）'
    );
  });

  it('整条建议：含策略阈值的合法输出应通过汇总护栏', () => {
    const merged = {
      summary: '你比对手便宜约 ¥15，可小幅上探',
      trend: '对手在涨，明天周五是你店旺日',
      inventory: '房量偏紧，卖得比平时快',
      action: '商务大床房 ¥236 → ¥243，若 14:00 前订单占比低于 40% 则回调稳价',
      actionData: {
        direction: 'up',
        adjustPercent: 3,
        steps: [{ room: '商务大床房', action: 'up', targetPrice: 243, condition: '立即执行' }],
      },
    };
    const r = runAdviceGuards(merged, PAYLOAD, {
      lengthLimits: { summary: 110, trend: 260, inventory: 160, action: 300 },
    });
    assert.equal(r.ok, true, `整条合法建议被误杀：${JSON.stringify(r.violations)}`);
  });

  it('房型编造仍然阻断（这条信任护栏必须保留）', () => {
    const merged = {
      summary: '小幅上探', trend: '', inventory: '',
      action: '不存在的房型提到 ¥250',
      actionData: {
        direction: 'up',
        steps: [{ room: '不存在的豪华房型', action: 'up', targetPrice: 250, condition: '立即' }],
      },
    };
    const r = runAdviceGuards(merged, PAYLOAD, {
      lengthLimits: { summary: 110, trend: 260, inventory: 160, action: 300 },
    });
    assert.equal(r.ok, false, '编造房型必须阻断');
    assert.ok(r.violations.some(v => v.type === 'room_name'));
  });
});
