#!/usr/bin/env node
// 套餐重设计 B1 · 迁移前核对（只读，连完即断）
// 输出每用户存量 vs 新配额的 grandfather 面积确认单。设计文档：
// docs/superpowers/specs/2026-10-08-plan-redesign-design.md
// 用法: node scripts/audit-plan-grandfather.mjs

import 'dotenv/config';
import mongoose from 'mongoose';
import { DEFAULT_PLAN_DEFINITIONS } from '../src/services/entitlements.mjs';
import User from '../src/models/User.mjs';
import AlertRule from '../src/models/AlertRule.mjs';
import MonitorList from '../src/models/MonitorList.mjs';
import AibotBot from '../src/models/AibotBot.mjs';
import AibotBinding from '../src/models/AibotBinding.mjs';

const capsByCode = new Map(DEFAULT_PLAN_DEFINITIONS.map((p) => [p.code, p]));

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('✅ 已连接 MongoDB（只读核对）\n');

  const [users, rules, monitors, bots, bindings] = await Promise.all([
    User.find().lean(),
    AlertRule.find().lean(),
    MonitorList.find().lean(),
    AibotBot.find().lean(),
    AibotBinding.find().lean(),
  ]);

  const byUser = (arr, key = 'userId') => {
    const m = new Map();
    for (const row of arr) {
      const id = String(row[key]);
      if (!m.has(id)) m.set(id, []);
      m.get(id).push(row);
    }
    return m;
  };
  const rulesBy = byUser(rules);
  const monitorsBy = byUser(monitors);
  const botsBy = byUser(bots);
  const bindingsBy = byUser(bindings);

  const label = (u) => u.nickname || u.username || u.email || String(u._id);
  const planDist = {};
  const grand = { overRules: 0, freeCustomRules: 0, overCompetitors: 0, overBots: 0, freeBindings: 0, overHotels: 0 };

  console.log('用户 | 套餐 | 生效规则(限) | 自定义生效 | 监控店(限) | 竞争圈max(限) | 自建机器人(限) | 群绑定 | pushMode | 标记');
  console.log('-'.repeat(120));

  for (const u of users) {
    const planCode = String(u.plan || 'free');
    planDist[planCode] = (planDist[planCode] || 0) + 1;
    const caps = capsByCode.get(planCode) || capsByCode.get('free');
    const uid = String(u._id);

    const myRules = rulesBy.get(uid) || [];
    const activeRules = myRules.filter((r) => r.enabled === true).length;
    const customActive = myRules.filter((r) => r.enabled === true && r.isSystem !== true).length;

    const myMonitors = monitorsBy.get(uid) || [];
    const activeMonitors = myMonitors.filter((m) => m.isActive !== false).length;
    const compCounts = myMonitors.map((m) => Array.isArray(m.competitorHotels) ? m.competitorHotels.length : 0);
    const maxComp = compCounts.length ? Math.max(...compCounts) : 0;

    const myBots = (botsBy.get(uid) || []).filter((b) => b.shared !== true).length;
    const myBindings = (bindingsBy.get(uid) || []).length;

    const flags = [];
    if (activeRules > caps.alertActiveRuleLimit) { flags.push('OVER_RULES(存量保用)'); grand.overRules++; }
    if (customActive > 0 && caps.alertCustomRuleEnabled !== true) { flags.push('FREE_CUSTOM_RULES(存量保用)'); grand.freeCustomRules++; }
    if (maxComp > caps.competitorLimit) { flags.push('OVER_COMPETITORS(采集侧自动截断)'); grand.overCompetitors++; }
    if (myBots > caps.wecomBotLimit) { flags.push('OVER_BOTS(存量保用)'); grand.overBots++; }
    if (myBindings > 0 && caps.wecomGroupNotifyEnabled !== true) { flags.push('FREE_BINDINGS(存量保用)'); grand.freeBindings++; }
    if (activeMonitors > caps.hotelLimit) { flags.push(`OVER_HOTELS(新增受限)`) ; grand.overHotels++; }

    console.log(
      `${label(u)} | ${planCode} | ${activeRules}(${caps.alertActiveRuleLimit}) | ${customActive} | ${activeMonitors}(${caps.hotelLimit}) | ${maxComp}(${caps.competitorLimit}) | ${myBots}(${caps.wecomBotLimit}) | ${myBindings} | ${u.alertPushMode || 'private(默认)'} | ${flags.join(' ') || '-'}`
    );
  }

  console.log('\n=== 汇总 ===');
  console.log(`用户套餐分布: ${JSON.stringify(planDist)}`);
  console.log(`告警生效规则超新上限: ${grand.overRules} 人（grandfather：存量保用，仅限制新建/再启用）`);
  console.log(`免费档存量自定义规则: ${grand.freeCustomRules} 人（grandfather：保用，不可新建）`);
  console.log(`竞争圈超新上限: ${grand.overCompetitors} 人（采集/展示侧按新 limit 截断，无回收）`);
  console.log(`自建机器人超上限: ${grand.overBots} 人（grandfather：保用，不可新建）`);
  console.log(`免费档存量群绑定: ${grand.freeBindings} 人（grandfather：保留收发，不可新建）`);
  console.log(`监控店数超上限: ${grand.overHotels} 人（存量不强制下线，新增受限）`);
  console.log(`alertrules 总数: ${rules.length}（enabled=${rules.filter((r) => r.enabled === true).length}，自定义=${rules.filter((r) => r.isSystem !== true).length}）`);

  await mongoose.disconnect();
  console.log('\n✅ 核对完成，连接已断开');
}

main().catch(async (err) => {
  console.error('❌', err);
  try { await mongoose.disconnect(); } catch {}
  process.exit(1);
});
