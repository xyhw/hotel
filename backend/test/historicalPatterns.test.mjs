// 历史规律提取（2026-10-18）：从 45 天历史数据挖本店个性化规律
//
// 历史数据分析结论（三店实测）：
//   1. 周几规律：周五/周六贵 +9%~+25%，周二/周三便宜——本店自己的需求日历
//   2. 挂价可信度：喜鹊倾城远期挂价 86% 偏低（实际更贵）；维也纳挂价即真价；全季幅度乱跳
//   3. 尾盘习惯：全季 20 天里 14 天晚上降价（22 点高发）——保价建议必须提示尾盘窗口
//   4. 市场联动度：全季 69% 天数与竞对同动（价格战高危）；维也纳 38%
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { extractHistoricalPatterns } from '../src/services/adviceCore.mjs';

// 构造 42 天历史（6 周）：
//   周几定价：周五/周六 280，周二/周三 200，其余 230
//   日内：每天两条记录（早 8 点、晚 21 点），75% 的天数晚上降 20 元
//   远期挂价：每条记录带 D+2 的挂价 = 当日价 - 30（故意挂低，实际更贵）
function buildHistory() {
  const hist = [];
  const today = new Date();
  for (let i = 42; i >= 1; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const date = d.toISOString().slice(0, 10);
    const dow = d.getDay();
    const base = (dow === 5 || dow === 6) ? 280 : (dow === 2 || dow === 3) ? 200 : 230;
    const eveningDrop = (i % 4 !== 0); // 75% 的天数晚降
    // 用本地时间构造当日的早 8 点/晚 21 点（避免 UTC 时区偏移跨天）
    const local = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const morningRec = { date, scrapedAt: new Date(local.getTime() + 8 * 3600000), minPrice: base, nearby: [{ minPrice: base - 10 }] };
    const eveningRec = { date, scrapedAt: new Date(local.getTime() + 21 * 3600000), minPrice: eveningDrop ? base - 20 : base, nearby: [{ minPrice: eveningDrop ? base - 30 : base - 10 }] };
    // D+2 挂价（故意低 30）：实际那天均价约 230/280 → 偏差 +30
    const d2 = new Date(d.getTime() + 2 * 86400000);
    const d2dow = d2.getDay();
    const d2Price = (d2dow === 5 || d2dow === 6) ? 280 : (d2dow === 2 || d2dow === 3) ? 200 : 230;
    morningRec.futurePrices = [{ date: d2.toISOString().slice(0, 10), minPrice: d2Price - 30 }];
    hist.push(morningRec, eveningRec);
  }
  return hist;
}

describe('extractHistoricalPatterns 周几规律', () => {
  it('周五/周六显著溢价、周二/周三显著折价进入 dowProfile', () => {
    const p = extractHistoricalPatterns(buildHistory());
    assert.ok(p.dowProfile.length >= 2, '应至少识别出 2 个显著日');
    const fri = p.dowProfile.find(x => x.dow === 5);
    const tue = p.dowProfile.find(x => x.dow === 2);
    assert.ok(fri && fri.devPct > 10, '周五溢价应 >10%，实际 ' + (fri && fri.devPct));
    assert.ok(tue && tue.devPct < -10, '周二折价应 <-10%，实际 ' + (tue && tue.devPct));
  });

  it('样本不足的周几不进 profile（防一周数据就下结论）', () => {
    const short = buildHistory().slice(-6); // 只有 3 天
    const p = extractHistoricalPatterns(short);
    assert.equal(p.dowProfile.length, 0);
  });
});

describe('extractHistoricalPatterns 挂价可信度', () => {
  it('挂价普遍偏低（实际更贵）→ forecastBias.upRate 高', () => {
    const p = extractHistoricalPatterns(buildHistory());
    assert.ok(p.forecastBias, '应产出 forecastBias');
    assert.ok(p.forecastBias.avgBias > 10, '平均偏差应 >10（挂价低 30），实际 ' + p.forecastBias.avgBias);
    assert.ok(p.forecastBias.upRate >= 70, '实际更贵的比例应 ≥70%，实际 ' + p.forecastBias.upRate);
    assert.ok(p.forecastBias.samples >= 20);
  });
});

describe('extractHistoricalPatterns 尾盘习惯', () => {
  it('75% 晚降 → eveningDropRate ≈ 75', () => {
    const p = extractHistoricalPatterns(buildHistory());
    assert.ok(p.eveningDropRate != null);
    assert.ok(p.eveningDropRate >= 60 && p.eveningDropRate <= 90, '应在 60-90 区间，实际 ' + p.eveningDropRate);
  });
});

describe('extractHistoricalPatterns 市场联动度', () => {
  it('竞对与我高度同动 → marketSyncPct 高', () => {
    const p = extractHistoricalPatterns(buildHistory());
    assert.ok(p.marketSyncPct != null, '应产出 marketSyncPct');
    assert.ok(p.marketSyncPct >= 60, '构造数据里竞对跟随我调价，联动应 ≥60%，实际 ' + p.marketSyncPct);
  });
});

describe('extractHistoricalPatterns 容错', () => {
  it('空历史不抛错，返回空结构', () => {
    const p = extractHistoricalPatterns([]);
    assert.equal(p.dowProfile.length, 0);
    assert.equal(p.forecastBias, null);
    assert.equal(p.eveningDropRate, null);
  });
});
