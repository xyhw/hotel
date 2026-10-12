// B2.1 套餐门控测试：告警规则上限/自建门控、企微通道档位门控、种子预算策略
// 风格对齐仓库惯例：纯函数断言 + 源码断言（无 DB 测试栈）+ deps 注入桩
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { DEFAULT_PLAN_DEFINITIONS, resolveActivePlan } from '../src/services/entitlements.mjs';
import { planSeedBudget } from '../src/services/alertRuleDefaults.mjs';
import { pushAlertNotification } from '../src/services/alertService.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const RULE = { metric: 'min_price', operator: 'lte', threshold: 300, severity: 'high', name: '价格预警' };
const LATEST = { hotelId: 'H1', hotelName: '甲店', minPrice: 280 };

describe('B2 套餐门控 · entitlements 字段', () => {
  it('三档告警/企微字段齐备且值符合设计', () => {
    const [free, pro, chain] = ['free', 'pro', 'enterprise'].map((c) => DEFAULT_PLAN_DEFINITIONS.find((p) => p.code === c));
    assert.equal(free.alertActiveRuleLimit, 3, 'free 生效规则上限 3');
    assert.equal(pro.alertActiveRuleLimit, 5, 'pro 生效规则上限 5');
    assert.equal(chain.alertActiveRuleLimit, 20, '连锁生效规则上限 20');
    assert.equal(free.alertCustomRuleEnabled, false, 'free 不可自建规则');
    assert.equal(pro.alertCustomRuleEnabled, true);
    assert.equal(chain.alertCustomRuleEnabled, true);
    assert.equal(free.wecomBotLimit, 0, 'free 自建机器人 0');
    assert.equal(pro.wecomBotLimit, 1);
    assert.equal(chain.wecomBotLimit, 3);
    assert.equal(free.wecomGroupNotifyEnabled, false, 'free 无群消息');
    assert.equal(pro.wecomGroupNotifyEnabled, true);
    assert.equal(chain.wecomGroupNotifyEnabled, true);
  });
});

describe('B2 套餐门控 · resolveActivePlan 有效档位', () => {
  it('过期付费档按 free 结算，有效档位原样返回', () => {
    assert.equal(resolveActivePlan({ plan: 'pro', planExpiry: new Date('2099-01-01') }), 'pro');
    assert.equal(resolveActivePlan({ plan: 'pro', planExpiry: new Date('2020-01-01') }), 'free', '过期 pro 按 free 结算');
    // 与 User.isPlanActive 同语义：付费档无到期日 = 过期（UI 展示、告警链路均此口径）
    assert.equal(resolveActivePlan({ plan: 'pro', planExpiry: null }), 'free', '无到期日付费档按 free 结算（与 model isPlanActive 一致）');
    assert.equal(resolveActivePlan({ plan: 'free' }), 'free');
    assert.equal(resolveActivePlan(null), 'free');
    assert.equal(resolveActivePlan({ plan: 'enterprise', isPlanActive: () => false }), 'free', 'doc 对象走 isPlanActive 方法');
  });
});

describe('B2 套餐门控 · planSeedBudget 种子预算', () => {
  it('剩余预算 = 上限 - 已生效，下界 0', () => {
    assert.equal(planSeedBudget(3, 0), 3);
    assert.equal(planSeedBudget(3, 2), 1);
    assert.equal(planSeedBudget(3, 6), 0, 'grandfather 超限用户无启用预算');
    assert.equal(planSeedBudget(20, 5), 15);
    assert.equal(planSeedBudget(5, 5), 0, 'pro 出生满限：默认规则只能种子为停用');
  });

  it('缺省/非法上限视为不限', () => {
    assert.equal(planSeedBudget(undefined, 2), Infinity);
    assert.equal(planSeedBudget('x', 1), Infinity);
    assert.equal(planSeedBudget(-1, 0), Infinity);
  });
});

describe('B2 套餐门控 · 种子策略（源码断言）', () => {
  it('系统规则不再复活、种子按预算分配', () => {
    const src = read('../src/services/alertRuleDefaults.mjs');
    assert.ok(src.includes('if (exists) continue'), '已有系统规则必须跳过（复活 bug 修复）');
    assert.ok(!src.includes('$set: { ...spec, userId }'), '旧的整包回写必须废除');
    assert.ok(src.includes('planSeedBudget'), '种子入口必须走预算函数');
    assert.ok(src.includes('enabled: enabledBudget > 0'), '默认规则种子必须受预算约束');
    assert.ok(src.includes("def?.alertCustomRuleEnabled === true"), '免费版不得种子默认规则');
  });
});

describe('B2 套餐门控 · 路由接入（源码断言）', () => {
  it('alerts：自建门控 + 生效上限拦截', () => {
    const src = read('../src/routes/alerts.mjs');
    assert.ok(src.includes('custom_rule_not_allowed'), 'POST /rules 必须挡免费版自建');
    assert.ok(src.includes('active_rule_limit_reached'), '新建/再启用必须受 alertActiveRuleLimit 约束');
    assert.ok(src.includes('existing.enabled !== true && payload.enabled === true'), 'PATCH 只拦停用→启用转换，编辑存量不受影响');
  });

  it('alertService：免费版解锁检测 + 群通道档位门控', () => {
    const src = read('../src/services/alertService.mjs');
    assert.ok(!src.includes("user.plan === 'free'"), 'checkAlerts 不得再按 free 整体 return');
    assert.ok(src.includes('wecomGroupNotifyEnabled'), 'push 通道必须按套餐门控群消息');
    assert.ok(src.includes('getPlanDefinition: (plan) => getPlanDefinition(plan)'), '生产 deps 必须注入权益读取');
  });

  it('aibot：机器人上限 + 群绑定/both 模式门控', () => {
    const src = read('../src/routes/aibot.mjs');
    assert.ok(src.includes('wecom_bot_limit_reached'), 'POST /bots 必须接 wecomBotLimit');
    assert.ok(src.includes('group_notify_not_enabled'), '群绑定与 both 模式必须接 wecomGroupNotifyEnabled');
    assert.ok((src.match(/group_notify_not_enabled/g) || []).length >= 3, 'POST /bindings + PATCH alert-mode(店级/用户级) 三处都要拦');
  });
});

describe('B2 套餐门控 · pushAlertNotification 行为（deps 桩）', () => {
  const makeDeps = (planDef, sent) => ({
    findActiveBindingByHotel: async () => ({ _id: 'b1', alertMode: null, webhookKey: 'k', bot: { label: '甲店助手' } }),
    findActiveIdentity: async () => ({ botId: 'bot-1', wecomUserid: 'wx-u1' }),
    sendAibotUserMsg: async () => { sent.private += 1; return { ok: true }; },
    sendWecomBotText: async () => { sent.group += 1; return { success: true }; },
    getPlanDefinition: async () => planDef,
  });

  it('免费档即便 alertPushMode=both 也强制私聊', async () => {
    const sent = { private: 0, group: 0 };
    const deps = makeDeps({ wecomGroupNotifyEnabled: false }, sent);
    const result = await pushAlertNotification(
      { _id: 'u1', plan: 'free', alertPushMode: 'both' },
      RULE, 280, LATEST, null, deps
    );
    assert.equal(result.success, true);
    assert.deepEqual(sent, { private: 1, group: 0 }, '免费档只走私聊，不进群');
  });

  it('付费档 both 模式保持双通知原行为', async () => {
    const sent = { private: 0, group: 0 };
    const deps = makeDeps({ wecomGroupNotifyEnabled: true }, sent);
    const result = await pushAlertNotification(
      { _id: 'u1', plan: 'pro', alertPushMode: 'both' },
      RULE, 280, LATEST, null, deps
    );
    assert.equal(result.success, true);
    assert.deepEqual(sent, { private: 1, group: 1 }, '付费档 both = 群+私聊');
  });

  it('deps 未注入权益读取时回退旧逻辑（兼容存量测试桩）', async () => {
    const sent = { private: 0, group: 0 };
    const deps = makeDeps({ wecomGroupNotifyEnabled: true }, sent);
    delete deps.getPlanDefinition;
    await pushAlertNotification(
      { _id: 'u1', alertPushMode: 'both' },
      RULE, 280, LATEST, null, deps
    );
    assert.deepEqual(sent, { private: 1, group: 1 }, '缺省回退 legacy 行为');
  });
});
