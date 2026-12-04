// scripts/scrapeHealthObserve.mjs — 采集健康度观察报告
// 用法（backend 目录下）：
//   node scripts/scrapeHealthObserve.mjs              # 近 7 天
//   node scripts/scrapeHealthObserve.mjs --days=30
//   node scripts/scrapeHealthObserve.mjs --hotel=ctrip:132615689
//
// 背景（2026-11-02）：
// 主采失败率曾因「未知」枚举校验 Bug 从 0% 飙到 90%、11-01 达 100%，
// 但因为没人持续看失败码分布，事故被埋了两天。本脚本用于常态巡检：
//   - 失败率与失败码分布（区分「真采集失败」与「代码/解析问题」）
//   - 按日趋势（定位突然恶化的起点）
//   - 失败最集中的酒店
//   - EMPTY_ROOM_LIST 的诊断片段（2026-11-02 起解析失败会带 reason/keys/snippet）
//   - 竞对补采健康度
import 'dotenv/config';
import mongoose from 'mongoose';
import ScrapeJob from '../src/models/ScrapeJob.mjs';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const DAYS = Math.max(1, Number(argOf('days', 7)) || 7);
const HOTEL = String(argOf('hotel', '')).trim();

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const bar = (rate) => '█'.repeat(Math.min(20, Math.round(rate / 5)));

/** 失败分类：区分「真采集失败」与「代码/解析问题」，避免把两类混在一起看 */
function classify(job) {
  const msg = String(job.errorMessage || '');
  const code = String(job.errorCode || '');
  if (/is not a valid enum value|validation failed/i.test(msg)) return '代码/校验问题';
  if (/EMPTY_ROOM_LIST|解析不出房型/i.test(msg) || code === 'EMPTY_ROOM_LIST') return '解析失败(结构/无房源)';
  if (/CTRIP_LOGIN_WALL|CTRIP_NO_SESSION|登录|会话/.test(msg) || /LOGIN_WALL|NO_SESSION/.test(code)) return '登录态失效';
  if (/未返回|风控/.test(msg)) return '风控/懒加载超时';
  if (/ERR_NETWORK|ERR_NET|ECONN|socket|NETWORK/i.test(msg)) return '网络异常';
  if (/浏览器启动失败|launchPersistentContext/.test(msg)) return '浏览器启动失败';
  if (/Timeout|TIMEOUT/i.test(msg) || code === 'TIMEOUT') return '超时';
  return '其他';
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  const now = new Date();
  const from = new Date(now.getTime() - DAYS * 86400000);
  const filter = { queuedAt: { $gte: from } };
  if (HOTEL) filter.hotelId = HOTEL;

  const jobs = await ScrapeJob.find(filter).lean();
  const mains = jobs.filter((j) => (j.jobType || 'main') === 'main');
  const comps = jobs.filter((j) => j.jobType === 'competitor');
  const futures = jobs.filter((j) => j.jobType === 'future7d');

  console.log(`\n=== 采集健康度观察 · 近 ${DAYS} 天 ===`);
  console.log(`时间窗: ${from.toISOString().slice(0, 16).replace('T', ' ')} ~ ${now.toISOString().slice(0, 16).replace('T', ' ')}${HOTEL ? ` | 酒店: ${HOTEL}` : '（全库）'}`);

  const summarize = (label, rows) => {
    const ok = rows.filter((j) => j.status === 'success').length;
    const fail = rows.filter((j) => j.status === 'failed').length;
    const running = rows.length - ok - fail;
    console.log(`  总数 ${String(rows.length).padStart(4)} | 成功 ${String(ok).padStart(4)} | 失败 ${String(fail).padStart(3)} | 成功率 ${pct(ok, ok + fail)}%${running ? ` | 未终态 ${running}` : ''}`);
    return { ok, fail };
  };

  console.log('\n▍任务总览');
  console.log(`  主采    `);
  const mainStat = summarize('主采', mains);
  console.log(`  竞对补采`);
  summarize('竞对', comps);
  if (futures.length) {
    console.log(`  未来7天 `);
    summarize('未来7天', futures);
  }

  // —— 失败分类（主采）——
  const mainFails = mains.filter((j) => j.status === 'failed');
  console.log('\n▍主采失败分类（区分真失败 vs 代码/解析问题）');
  if (!mainFails.length) {
    console.log('  ✅ 无失败');
  } else {
    const buckets = {};
    for (const j of mainFails) {
      const k = classify(j);
      buckets[k] = (buckets[k] || 0) + 1;
    }
    for (const [k, v] of Object.entries(buckets).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(v).padStart(3)} 次 (${String(pct(v, mainFails.length)).padStart(5)}%)  ${k}`);
    }
  }

  // —— 原始错误码分布 ——
  console.log('\n▍主采失败码分布（Top 8）');
  const codes = {};
  for (const j of mainFails) {
    const k = j.errorCode || 'NO_CODE';
    codes[k] = (codes[k] || 0) + 1;
  }
  const codeEntries = Object.entries(codes).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (!codeEntries.length) console.log('  （无）');
  for (const [k, v] of codeEntries) console.log(`  ${String(v).padStart(3)} 次  ${k}`);

  // —— 按日趋势 ——
  console.log('\n▍按日失败率（定位突然恶化的起点）');
  const byDate = {};
  for (const j of mains) {
    const d = new Date(j.queuedAt).toISOString().slice(0, 10);
    byDate[d] = byDate[d] || { ok: 0, fail: 0 };
    if (j.status === 'success') byDate[d].ok++;
    else if (j.status === 'failed') byDate[d].fail++;
  }
  const dates = Object.keys(byDate).sort();
  if (!dates.length) {
    console.log('  （无数据）');
  } else {
    for (const d of dates) {
      const { ok, fail } = byDate[d];
      const total = ok + fail;
      const rate = pct(fail, total);
      const flag = rate >= 80 ? ' ⚠️' : rate >= 50 ? ' ⚠' : '';
      console.log(`  ${d}  成功${String(ok).padStart(3)} 失败${String(fail).padStart(3)}  ${String(rate).padStart(5)}%  ${bar(rate)}${flag}`);
    }
  }

  // —— 失败最集中的酒店 ——
  console.log('\n▍失败最集中的酒店（Top 5）');
  const byHotel = {};
  for (const j of mainFails) {
    const k = j.hotelId || '-';
    byHotel[k] = byHotel[k] || { name: j.hotelName || '', fail: 0, kinds: {} };
    byHotel[k].fail++;
    const kind = classify(j);
    byHotel[k].kinds[kind] = (byHotel[k].kinds[kind] || 0) + 1;
  }
  const hotelEntries = Object.entries(byHotel).sort((a, b) => b[1].fail - a[1].fail).slice(0, 5);
  if (!hotelEntries.length) console.log('  （无）');
  for (const [id, info] of hotelEntries) {
    const kinds = Object.entries(info.kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(', ');
    console.log(`  ${info.name || id}  失败 ${info.fail} 次`);
    console.log(`     ${kinds}`);
  }

  // —— EMPTY_ROOM_LIST 诊断片段（2026-11-02 起解析失败会带证据）——
  const emptyFails = jobs
    .filter((j) => j.status === 'failed' && /EMPTY_ROOM_LIST|解析不出房型/.test(String(j.errorMessage || '') + String(j.errorCode || '')))
    .sort((a, b) => new Date(b.queuedAt) - new Date(a.queuedAt))
    .slice(0, 5);
  if (emptyFails.length) {
    console.log('\n▍EMPTY_ROOM_LIST 诊断样本（最近 5 条）');
    for (const j of emptyFails) {
      const t = new Date(j.queuedAt).toISOString().slice(5, 16).replace('T', ' ');
      const msg = String(j.errorMessage || '');
      const hasDiag = /reason=/.test(msg);
      console.log(`  ${t} ${j.hotelName || j.hotelId}`);
      console.log(`     ${hasDiag ? msg.slice(0, 320) : '（旧数据无诊断片段：接口未返回或未留证）'}`);
    }
  }

  // —— 竞对补采健康度 ——
  console.log('\n▍竞对补采健康度');
  if (!comps.length) {
    console.log('  （窗口内无竞对补采任务）');
  } else {
    const compFail = comps.filter((j) => j.status === 'failed');
    const noResult = comps.filter((j) => Array.isArray(j.competitorResults) && j.competitorResults.length === 0 && j.status === 'success');
    const perStatus = {};
    for (const j of comps) {
      for (const r of (j.competitorResults || [])) {
        perStatus[r.status] = (perStatus[r.status] || 0) + 1;
      }
    }
    console.log(`  逐家结果分布: ${Object.keys(perStatus).length ? JSON.stringify(perStatus) : '（无逐家结果记录）'}`);
    if (noResult.length) console.log(`  ⚠️ ${noResult.length} 个成功任务没有逐家结果（旧数据）`);
    if (compFail.length) {
      const kinds = {};
      for (const j of compFail) {
        const k = classify(j);
        kinds[k] = (kinds[k] || 0) + 1;
      }
      console.log(`  失败分类: ${JSON.stringify(kinds)}`);
    }
  }

  console.log('\n▍提示');
  console.log('  · 「代码/校验问题」「解析失败」属代码侧问题，需优先修；');
  console.log('  · 「风控/网络」「浏览器启动失败」属链路问题，看是否集中在特定时段；');
  console.log('  · 失败率突然跳到 80%+，先看按日趋势里是哪天开始恶化，再对时间点找改动。\n');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('观察脚本执行失败:', err?.message || err);
  process.exit(1);
});
