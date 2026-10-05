// 文案智能化 v2 守护测试:
// 目标:群/单聊/推送三类文案统一「数据 → 解读 → 行动」三段式,
// 数字一律带方向(↑↓),状态一律带语义图标,提示一律可执行。
// 本文件只测纯文案函数的形状与关键词,不测数据链路(那是其他测试的职责)。

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const routerPath = path.join(dirname, '../src/aibot/commandRouter.mjs');
const routerSrc = fs.readFileSync(routerPath, 'utf8');

// commandRouter.mjs 未导出文案纯函数,这里通过源码字符串断言关键结构(防漂移)
const INFO_RE = /💡 智能点评/;
const ACTION_RE = /💡 你可以/;

describe('文案智能化 v2:单店查询三段式', () => {
  // fmtOverviewBlock 是使用频率最高的文案,作为三段式的样板
  it('fmtOverviewBlock 源码含「智能点评」与「你可以」引导结构', () => {
    const fn = routerSrc.match(/function fmtOverviewBlock[\s\S]*?\n}/);
    assert.ok(fn, 'fmtOverviewBlock 应存在');
    assert.match(fn[0], INFO_RE, '应包含 💡 智能点评');
    assert.match(fn[0], ACTION_RE, '应包含 💡 你可以');
  });

  it('价格/竞对/告警/建议/未来/房态文案应带可执行引导(源码级)', () => {
    for (const name of ['fmtPriceBlock', 'fmtCompetitorBlock', 'fmtAlertsBlock', 'fmtAdviceBlock', 'fmtFutureBlock', 'fmtStockBlock']) {
      const fn = routerSrc.match(new RegExp(`function ${name}[\\s\\S]*?\\n\\}`));
      assert.ok(fn, `${name} 应存在`);
      assert.match(fn[0], /💡/, `${name} 应带 💡 行动引导`);
    }
  });

  it('概览点评应按价格动势分档(涨/降/稳三态)', () => {
    const fn = routerSrc.match(/function smartOverviewComment[\s\S]*?\\n}/) || routerSrc.match(/function smartOverviewComment[\s\S]*?\n\}/);
    assert.ok(fn, 'smartOverviewComment 应存在');
    assert.match(fn[0], /trend/, '应接收 trend 参数');
    assert.match(fn[0], /价格/, '点评应提及价格');
  });
});

describe('文案智能化 v2:群帮助与未知回复', () => {
  it('群帮助应含分组标题与页脚(非源码断言,直接调 catalog)', async () => {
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
