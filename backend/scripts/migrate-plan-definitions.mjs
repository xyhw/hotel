#!/usr/bin/env node
// 套餐定义迁移：写入 17 字段三档制规范值（free/pro/enterprise），删除 api 档。
// 默认 DRY-RUN 只打印 diff 不写入；确认后加 --apply 执行（执行前自动备份原值）。
// 设计文档: docs/superpowers/specs/2026-10-08-plan-redesign-design.md
// 用法: node scripts/migrate-plan-definitions.mjs [--apply]

import 'dotenv/config';
import mongoose from 'mongoose';
import { writeFileSync, mkdirSync } from 'node:fs';
import SystemConfig from '../src/models/SystemConfig.mjs';
import {
  DEFAULT_PLAN_DEFINITIONS,
  savePlanDefinitions,
  getPlanDefinitions,
} from '../src/services/entitlements.mjs';

const APPLY = process.argv.includes('--apply');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(APPLY ? '⚠️  APPLY 模式（将写入）' : '🔍 DRY-RUN 模式（默认，不写入。确认后加 --apply）');

  const row = await SystemConfig.findOne({ key: 'admin.planDefinitions' }).lean();
  const saved = Array.isArray(row?.value) ? row.value : [];
  const byCode = new Map(saved.map((x) => [String(x?.code), x]));

  const canonical = structuredClone(DEFAULT_PLAN_DEFINITIONS);
  const canonicalCodes = new Set(canonical.map((p) => p.code));

  const diff = [];
  for (const plan of canonical) {
    const old = byCode.get(plan.code) || {};
    for (const k of Object.keys(plan)) {
      if (k === 'code') continue;
      const oldV = old[k];
      if (oldV === undefined) {
        diff.push(`${plan.code}.${k}: (缺省) -> ${JSON.stringify(plan[k])}  [新增字段]`);
      } else if (JSON.stringify(oldV) !== JSON.stringify(plan[k])) {
        diff.push(`${plan.code}.${k}: ${JSON.stringify(oldV)} -> ${JSON.stringify(plan[k])}`);
      }
    }
    for (const k of Object.keys(old)) {
      if (k === 'code' || k === '_id') continue;
      if (!(k in plan)) {
        diff.push(`${plan.code}.${k}: ${JSON.stringify(old[k])} -> (删除废弃字段)`);
      }
    }
  }
  for (const code of byCode.keys()) {
    if (!canonicalCodes.has(code)) {
      diff.push(`整档 "${code}": 删除（生产 0 用户，无迁移成本）`);
    }
  }

  console.log('\n=== 迁移 diff（DB 现值 -> 规范值）===');
  if (!diff.length) console.log('（无差异）');
  diff.forEach((l) => console.log('  ' + l));

  if (!APPLY) {
    console.log('\n🔍 DRY-RUN 结束，未写入任何数据。');
    await mongoose.disconnect();
    return;
  }

  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = '/home/bttme/backups/hotelradar';
  mkdirSync(dir, { recursive: true });
  const backupPath = `${dir}/planDefinitions-backup-${ts}.json`;
  writeFileSync(backupPath, JSON.stringify({ key: 'admin.planDefinitions', value: saved }, null, 2));
  console.log(`\n💾 已备份原值 -> ${backupPath}`);

  await savePlanDefinitions(canonical);
  const readback = await getPlanDefinitions();
  console.log('\n=== 写入后读取校验（合并层）===');
  for (const p of readback) {
    console.log(
      `  ${p.code}(${p.name}): competitorLimit=${p.competitorLimit} cooldownDays=${p.competitorChangeCooldownDays} alertActiveRuleLimit=${p.alertActiveRuleLimit} aiAdviceMonthlyLimit=${p.aiAdviceMonthlyLimit} wecomBotLimit=${p.wecomBotLimit} stockFieldVisible=${p.stockFieldVisible}`
    );
  }
  console.log(`\n✅ 迁移完成，共 ${readback.length} 档`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('❌', err);
  try { await mongoose.disconnect(); } catch {}
  process.exit(1);
});
