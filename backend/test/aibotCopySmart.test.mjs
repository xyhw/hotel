// 文案智能化 v3 守护测试(收益管理白话版):
// 目标:全部文案从「数据播报」升级为「驻店收益经理」口吻 ——
//   • 每块 = 数据 → 💡收益解读(白话判断:该提价/该稳住/该放量) → 💡这么做(可执行动作)
//   • 金额口径一律绝对差价(¥X),不用百分比模糊表述
//   • 店名用全名,不做截短
//   • 解读禁股市口吻(上行/收窄/平台期等)
// 本文件只测纯文案结构,不测数据链路(那是其他测试的职责)。

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const routerPath = path.join(dirname, '../src/aibot/commandRouter.mjs');
const routerSrc = fs.readFileSync(routerPath, 'utf8');

// v3 新锚词:白话收益管理口吻
const INFO_RE = /💡 收益解读/;
const ACTION_RE = /💡 这么做/;

describe('文案 v3:单店查询三段式(收益管理白话)', () => {
  it('fmtOverviewBlock 应含「收益解读」与「这么做」', () => {
    const fn = routerSrc.match(/function fmtOverviewBlock[\s\S]*?\n}/);
    assert.ok(fn, 'fmtOverviewBlock 应存在');
    assert.match(fn[0], INFO_RE, '应包含 💡 收益解读');
    assert.match(fn[0], ACTION_RE, '应包含 💡 这么做');
    // 概览必展示均价(v2 漏掉的关键指标)
    assert.match(fn[0], /均价/, '概览应展示均价');
  });

  it('六大查询块都应带 💡 引导', () => {
    for (const name of ['fmtPriceBlock', 'fmtCompetitorBlock', 'fmtAlertsBlock', 'fmtAdviceBlock', 'fmtFutureBlock', 'fmtStockBlock']) {
      const fn = routerSrc.match(new RegExp(`function ${name}[\\s\\S]*?\\n\\}`));
      assert.ok(fn, `${name} 应存在`);
      assert.match(fn[0], /💡/, `${name} 应带 💡 引导`);
    }
  });

  it('解读动词只用白话三态:该提价/该稳住/该放量(无股市口吻)', () => {
    // smartComment 系列函数源码里不应出现股市口吻词
    const banned = ['上行', '收窄', '放量抢客', '平台期', '拐点', '溢价空间', '折扣收窄'];
    const commentFns = routerSrc.match(/function smart[\w]+[\s\S]*?\n}/g) || [];
    assert.ok(commentFns.length >= 3, `应存在>=3个点评函数,现 ${commentFns.length}`);
    for (const src of commentFns) {
      for (const w of banned) {
        assert.ok(!src.includes(w), `点评函数不应含股市口吻「${w}」: ${src.slice(0, 60)}`);
      }
    }
  });

  it('竞对块价差用绝对金额(¥X),不用百分比', () => {
    // 价差列在 competitorTable(表构造器),解读在 smartCompetitorComment
    const tbl = routerSrc.match(/function competitorTable[\s\S]*?\n}/);
    assert.ok(tbl, 'competitorTable 应存在');
    assert.match(tbl[0], /价差/, '应有价差列');
    assert.match(tbl[0], /距离/, '应有距离列');
    const cmt = routerSrc.match(/function smartCompetitorComment[\s\S]*?\n}/);
    assert.ok(cmt, 'smartCompetitorComment 应存在');
    assert.doesNotMatch(cmt[0], /%/, '竞对解读不用百分比');
  });

  it('未来走势表应含售罄率列', () => {
    const fn = routerSrc.match(/function fmtFutureBlock[\s\S]*?\n}/);
    assert.ok(fn, 'fmtFutureBlock 应存在');
    assert.match(fn[0], /售罄率/, '未来表应含售罄率');
  });

  it('AI 建议块应含数据穿透段(跟昨天比/跟上週比/竞对动静)', () => {
    // 穿透行在 adviceInsightLines,规则翻译在 adviceRuleLines,拼接在 fmtAdviceBlock
    const ins = routerSrc.match(/function adviceInsightLines[\s\S]*?\n}/);
    assert.ok(ins, 'adviceInsightLines 应存在');
    assert.match(ins[0], /跟昨天比/, '应有昨日对比');
    assert.match(ins[0], /跟上周同一天比/, '应有上周对比');
    assert.match(ins[0], /近 7 天/, '应有 7 天区间');
    assert.match(ins[0], /对手的动静/, '应有竞对动势');
    const fmt = routerSrc.match(/function fmtAdviceBlock[\s\S]*?\n}/);
    assert.ok(fmt, 'fmtAdviceBlock 应存在');
    assert.match(fmt[0], /数据穿透/, '建议块应含穿透段标题');
    assert.match(fmt[0], /为什么这么建议/, '建议块应含规则段标题');
  });
});

describe('文案 v3:告警与规则', () => {
  it('告警行应带处理时限标注', () => {
    // 时限映射在 alertDeadlineText,拼接在 fmtAlertsBlock
    const dl = routerSrc.match(/function alertDeadlineText[\s\S]*?\n}/);
    assert.ok(dl, 'alertDeadlineText 应存在');
    assert.match(dl[0], /需马上处理/, 'high 应为需马上处理');
    assert.match(dl[0], /今天内看完/, 'medium 应为今天内看完');
    assert.match(dl[0], /有空再看/, 'low 应为有空再看');
    const fmt = routerSrc.match(/function fmtAlertsBlock[\s\S]*?\n}/);
    assert.ok(fmt, 'fmtAlertsBlock 应存在');
    assert.match(fmt[0], /alertDeadlineText/, '告警行应拼接处理时限');
  });
});

describe('文案 v3:群帮助与未知回复', () => {
  it('群帮助应含分组标题与页脚(直接调 catalog)', async () => {
    const { renderHelpText, renderUnknownText } = await import('../src/aibot/catalog.mjs');
    const help = renderHelpText();
    assert.match(help, /📊 \*\*查询\*\*/, '应有查询分组');
    assert.match(help, /⚙️ \*\*设置\*\*/, '应有设置分组');
    assert.match(help, /💡/, '应有页脚提示');
    const unknown = renderUnknownText('试试：');
    assert.match(unknown, /^试试：/, 'unknown 应前置原因句');
  });

  it('群帮助主指令应按业务分组展开、次指令折叠', async () => {
    const { listPrimaryIntents, listSecondaryIntents } = await import('../src/aibot/catalog.mjs');
    const primary = listPrimaryIntents();
    const secondary = listSecondaryIntents();
    assert.ok(primary.length >= 8, `主指令应≥8,现 ${primary.length}`);
    assert.ok(secondary.length >= 4, `次指令应≥4,现 ${secondary.length}`);
    assert.ok(primary.every((it) => it.usage && it.desc), '主指令必须有 usage+desc');
  });
});
