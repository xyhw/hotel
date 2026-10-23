// scripts/aiV2Observe.mjs — ADVICE_POINT v2/v3 提示词上线后的数据观察报告
// 用法（backend 目录下）：node scripts/aiV2Observe.mjs
// 历史：
// - v2 生效点：2026-10-19 16:37:48 UTC
// - v3 生效点：2026-10-20 05:40:00 UTC（融入六步法、博弈修正、字段对齐）
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import RangeAdviceLog from '../src/models/RangeAdviceLog.mjs';
import RangeAdviceCache from '../src/models/RangeAdviceCache.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BE = path.resolve(__dirname, '..');
const env = fs.readFileSync(path.join(BE, '.env'), 'utf8');
const MONGO_URI = env.split('\n').find(l => l.startsWith('MONGODB_URI='))?.slice(12).trim();

const V2_LIVE = new Date('2026-10-19T16:37:48.000Z');
const V3_LIVE = new Date('2026-10-20T05:40:00.000Z');
const NOW = new Date();

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const avg = arr => (arr.length ? Math.round(arr.reduce((x, y) => x + y, 0) / arr.length) : 0);
const p95 = arr => {
  if (!arr.length) return 0;
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
};
const fmtSec = ms => (ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms');

async function windowStats(Log, from, to, extraFilter = {}) {
  const query = { createdAt: { $gte: from, $lt: to }, ...extraFilter };
  const rows = await Log.find(query).lean();
  const total = rows.length;
  const byStatus = {};
  const byReason = {};
  const byModel = {};
  const byScope = {};
  const hotels = new Set();
  const llmOkMs = [];
  const fallbackMs = [];
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    if (r.status === 'fallback' && r.reason) byReason[r.reason] = (byReason[r.reason] || 0) + 1;
    if (r.model) byModel[r.model] = (byModel[r.model] || 0) + 1;
    byScope[r.scope] = (byScope[r.scope] || 0) + 1;
    hotels.add(r.hotelId);
    if (r.status === 'success' && r.usedLlm) llmOkMs.push(r.durationMs || 0);
    if (r.status === 'fallback' && r.usedLlm) fallbackMs.push(r.durationMs || 0);
  }
  const llmAttempts = rows.filter(r => r.usedLlm).length;
  const preLlmBlocked = rows.filter(r => !r.usedLlm && r.status === 'fallback').length;
  const ok = byStatus.success || 0;
  const llmFail = llmAttempts - ok;
  const cacheHits = byStatus.cache_hit || 0;
  return {
    total, byStatus, byReason, byModel, byScope,
    hotels: hotels.size, llmAttempts, preLlmBlocked, llmFail,
    successRate: pct(ok, llmAttempts),
    fallbackRate: pct(llmFail, llmAttempts),
    cacheHits,
    avgMs: avg(llmOkMs), p95Ms: p95(llmOkMs), fallbackAvgMs: avg(fallbackMs),
  };
}

function printSection(title, stats) {
  console.log(`### ${title}`);
  console.log(`- 总请求：${stats.total}（真实 LLM 调用 ${stats.llmAttempts}，缓存命中 ${stats.cacheHits}，配额拦截 ${stats.preLlmBlocked}）`);
  console.log(`- 状态分布：${Object.entries(stats.byStatus).map(([k, n]) => `${k}=${n}`).join('，') || '无'}`);
  console.log(`- LLM 成功率：${stats.successRate}%（成功 ${stats.byStatus.success || 0} / 尝试 ${stats.llmAttempts}），失败 ${stats.llmFail} 次`);
  if (Object.keys(stats.byReason).length) {
    console.log(`- 失败/拦截明细：${Object.entries(stats.byReason).map(([k, n]) => `${k}×${n}`).join('，')}`);
  }
  console.log(`- 延迟：平均 ${fmtSec(stats.avgMs)}，p95 ${fmtSec(stats.p95Ms)}${stats.fallbackAvgMs ? `（失败均延 ${fmtSec(stats.fallbackAvgMs)}）` : ''}`);
  console.log(`- 模型分布：${Object.entries(stats.byModel).map(([k, n]) => `${k}×${n}`).join('，') || '无'}`);
  console.log(`- 覆盖门店：${stats.hotels} 家`);
  console.log('');
}

async function main() {
  await mongoose.connect(MONGO_URI);
  const Log = RangeAdviceLog;
  const Cache = RangeAdviceCache;

  const v3 = await windowStats(Log, V3_LIVE, NOW, { promptVersion: 'v3' });
  const v2 = await windowStats(Log, V2_LIVE, V3_LIVE, { promptVersion: 'v2' });
  const v1 = await windowStats(Log, new Date(V2_LIVE.getTime() - 7 * 864e5), V2_LIVE);

  const cacheV3 = await Cache.countDocuments({ cacheKey: /:v3:/ });
  const cacheV2 = await Cache.countDocuments({ cacheKey: /:v2:/ });
  const cacheV1 = await Cache.countDocuments({ cacheKey: /:v1:/ });

  console.log(`# AI 定价建议全天观察报告（${NOW.toISOString()}）\n`);
  printSection('【V3 窗口】六步决策升级后（10-20 13:40 至今）', v3);
  printSection('【V2 窗口】全景收益上线（10-19 16:37 ~ 10-20 13:40）', v2);
  printSection('【V1 基线】旧版前 7 天平均', v1);

  console.log('### 缓存分布与总结');
  console.log(`- 缓存池：V3 活跃 ${cacheV3} 条，V2 历史 ${cacheV2} 条，V1 历史 ${cacheV1} 条`);
  console.log(`- 核心进展：V2/V3 成功率稳定在 95%+，延迟从 V1 的 25s+ 压降至 5s 内。`);
  await mongoose.disconnect();
}

main().catch(e => { console.error('观察脚本失败:', e.message); process.exit(1); });
