// backend/test/aibotSingleHelp.test.mjs
// 单聊菜单优化（2026-10-28 用户确认的设计）：
//   ① 单聊帮助改为 catalog 单一事实源（renderSingleHelpText），杜绝与群菜单双源漂移
//   ② 回执带免密深链的指令在菜单中带 🔗 标记（overview/competitor/alerts/advice/advice_review）
//   ③ 群专用指令（bind/unbind/chat_hotels/switch）移出单聊菜单，仅底部一行提示
//   ④ 「登录」独立成 🔑 网页版区，文案为 24 小时可重复（旧文案是过期的"10 分钟一次性"）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderSingleHelpText, INTENTS } from '../src/aibot/catalog.mjs';

const routerSrc = readFileSync(new URL('../src/aibot/commandRouter.mjs', import.meta.url), 'utf8');

const menu = renderSingleHelpText();

describe('renderSingleHelpText：catalog 单一事实源', () => {
  it('三区结构完整（查询 / 设置 / 网页版）', () => {
    assert.match(menu, /📊 \*\*查询\*\*/, '须有查询区');
    assert.match(menu, /⚙️ \*\*设置\*\*/, '须有设置区');
    assert.match(menu, /🔑 \*\*网页版\*\*/, '须有独立网页版区');
  });

  it('可跳转指令带 🔗 标记', () => {
    // 五类意图的回执带免密深链（h5Links.intentDetailLink 映射）
    for (const key of ['概览', '竞对', '告警', '建议', '复盘']) {
      const line = menu.split('\n').find((l) => l.includes(`- ${key}`));
      assert.ok(line, `菜单须含「${key}」`);
      assert.match(line, /🔗/, `「${key}」行须带 🔗 标记`);
    }
    // 价格/库存/未来 无深链，不应带 🔗
    for (const key of ['价格', '库存', '未来']) {
      const line = menu.split('\n').find((l) => l.includes(`- ${key}`));
      if (line) assert.doesNotMatch(line, /🔗/, `「${key}」无深链不应带 🔗`);
    }
  });

  it('群专用指令不出现在单聊菜单正文', () => {
    for (const kw of ['绑定 <口令>', '解绑', '本群酒店', '切换 <序号>']) {
      assert.ok(!menu.includes(kw), `单聊菜单不应出现群指令「${kw}」（仅底部提示）`);
    }
    assert.match(menu, /群内 @机器人/, '底部须保留群指令引导一行');
  });

  it('登录文案为 24 小时可重复（替换过期的 10 分钟一次性）', () => {
    assert.match(menu, /登录.*24 小时/, '登录须说明 24 小时可重复');
    assert.ok(!menu.includes('10 分钟'), '不得残留旧文案「10 分钟」');
  });

  it('🔗 图例说明存在', () => {
    assert.match(menu, /🔗.*直达链接|🔗.*点开即看|🔗 带此标记/, '须有 🔗 含义说明');
  });

  it('群指令意图已标 groupOnly（catalog 数据完整性）', () => {
    const groupOnlyKeys = INTENTS.filter((it) => it.groupOnly).map((it) => it.key);
    // 2026-11-04：switch 移出 groupOnly——单聊多店账号也支持「切换门店」（优化 2）
    for (const k of ['bind', 'unbind', 'chat_hotels']) {
      assert.ok(groupOnlyKeys.includes(k), `${k} 须标 groupOnly`);
    }
    assert.ok(!groupOnlyKeys.includes('switch'), 'switch 单聊不再拦截');
  });

  it('可跳转意图已标 linkHint', () => {
    const linkKeys = INTENTS.filter((it) => it.linkHint).map((it) => it.key);
    for (const k of ['overview', 'competitor', 'alerts', 'advice', 'advice_review']) {
      assert.ok(linkKeys.includes(k), `${k} 须标 linkHint`);
    }
  });
});

describe('commandRouter 委托契约', () => {
  it('singleHelpText 委托 catalog 渲染，不再硬编码长文案', () => {
    assert.match(routerSrc, /renderSingleHelpText/, '须引用 catalog 的渲染函数');
    // 硬编码文案应已删除（旧的"10 分钟有效"不在 router 源码里）
    assert.ok(!routerSrc.includes('10 分钟有效，点开即登'), '旧硬编码文案须清除');
  });
});
