// 回复排版工具:群内回复的统一版式。
// 企微 markdown 渲染不稳定,故排版只依赖「对齐 + 分隔线 + 图标」这类纯文本手段。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  displayWidth,
  padEnd,
  divider,
  money,
  percent,
  relTime,
  kvRows,
  bullets,
  card,
  table,
  clipText,
  truncateLines,
  MAX_LINES,
} from '../src/aibot/replyFormat.mjs';

describe('displayWidth 显示宽度', () => {
  it('CJK/全角/emoji 记 2 宽,ASCII 记 1 宽', () => {
    assert.equal(displayWidth('abc'), 3);
    assert.equal(displayWidth('中文'), 4);
    assert.equal(displayWidth('中文abc'), 7);
    assert.equal(displayWidth('¥352'), 4);
    assert.equal(displayWidth('🔴'), 2);
    assert.equal(displayWidth('（全角括号）'), 12);
  });

  it('emoji 变体选择符/零宽连接符计 0 宽(否则 ⚠️ 会虚增宽度破坏对齐)', () => {
    assert.equal(displayWidth('⚠️'), 2);
    assert.equal(displayWidth('⚠️偏少'), 6);
    assert.equal(displayWidth('🔴'), 2);
  });

  it('空值与 undefined 安全', () => {
    assert.equal(displayWidth(''), 0);
    assert.equal(displayWidth(null), 0);
    assert.equal(displayWidth(undefined), 0);
  });
});

describe('padEnd 按显示宽度右补空格', () => {
  it('补齐到目标宽度(中英混排对齐)', () => {
    assert.equal(padEnd('中文', 6), '中文  ');
    assert.equal(padEnd('abc', 6), 'abc   ');
    assert.equal(padEnd('中文abc', 7), '中文abc');
  });

  it('已超宽不截断(避免丢字)', () => {
    assert.equal(padEnd('中文中文', 4), '中文中文');
  });
});

describe('divider 分隔线', () => {
  it('默认宽度 20', () => {
    assert.equal(divider(), '─'.repeat(20));
    assert.equal(displayWidth(divider()), 20);
  });

  it('可指定宽度', () => {
    assert.equal(divider(8), '─'.repeat(8));
  });
});

describe('money 金额格式化', () => {
  it('正常金额带 ¥ 前缀', () => {
    assert.equal(money(352), '¥352');
    assert.equal(money('388'), '¥388');
    assert.equal(money(352.6), '¥353');
  });

  it('缺失/零值统一为破折号(避免群里出现 ¥0 误导)', () => {
    assert.equal(money(0), '—');
    assert.equal(money(null), '—');
    assert.equal(money(undefined), '—');
    assert.equal(money(''), '—');
    assert.equal(money('abc'), '—');
  });
});

describe('percent 百分比格式化', () => {
  it('正数带 + 号,负数带 - 号', () => {
    assert.equal(percent(12.5), '+12.5%');
    assert.equal(percent(-8), '-8%');
    assert.equal(percent(0), '0%');
  });

  it('缺失值统一破折号', () => {
    assert.equal(percent(null), '—');
    assert.equal(percent(undefined), '—');
  });
});

describe('relTime 相对时间', () => {
  const now = new Date('2026-10-01T12:00:00Z');

  it('分钟/小时/天三档', () => {
    assert.equal(relTime(new Date('2026-10-01T11:58:00Z'), now), '2 分钟前');
    assert.equal(relTime(new Date('2026-10-01T09:00:00Z'), now), '3 小时前');
    assert.equal(relTime(new Date('2026-09-29T12:00:00Z'), now), '2 天前');
  });

  it('一分钟内与未来时间都给友好文案', () => {
    assert.equal(relTime(new Date('2026-10-01T11:59:30Z'), now), '刚刚');
    assert.equal(relTime(new Date('2026-10-01T12:05:00Z'), now), '刚刚');
  });

  it('空值返回破折号', () => {
    assert.equal(relTime(null, now), '—');
  });
});

describe('kvRows 键值对齐', () => {
  it('按最长 label 补齐,中英混排仍对齐', () => {
    const out = kvRows([
      ['今日最低', '¥352'],
      ['房型', '5 个'],
    ]);
    const lines = out.split('\n');
    assert.equal(lines[0], '今日最低  ¥352');
    assert.equal(lines[1], '房型      5 个');
    // 值起始列一致 = 对齐成功
    assert.equal(displayWidth(lines[0].split('¥')[0]), displayWidth(lines[1].split('5')[0]));
  });

  it('跳过空值行,不产生“标签 + 破折号”噪音', () => {
    const out = kvRows([
      ['今日最低', '¥352'],
      ['竞对均价', ''],
      ['紧张房型', '1 个'],
    ]);
    assert.equal(out.split('\n').length, 2);
    assert.doesNotMatch(out, /竞对均价/);
  });

  it('空输入返回空串', () => {
    assert.equal(kvRows([]), '');
    assert.equal(kvRows(null), '');
  });
});

describe('clipText 长文本截断', () => {
  it('未超宽原样返回', () => {
    assert.equal(clipText('汉庭酒店', 22), '汉庭酒店');
  });

  it('超宽截断并加省略号(按显示宽计,非码元数)', () => {
    const long = '维也纳酒店（5.0深化版平顶山卫东区万达广场店）';
    assert.ok(displayWidth(long) > 22);
    const out = clipText(long, 22);
    assert.ok(displayWidth(out) <= 22, `截断后应不超 22 宽,实为 ${displayWidth(out)}`);
    assert.ok(out.endsWith('…'));
  });

  it('非法宽度原样返回(不误伤)', () => {
    assert.equal(clipText('任意长度文本', 0), '任意长度文本');
    assert.equal(clipText('任意长度文本', NaN), '任意长度文本');
  });
});

describe('table 单元格列宽限制', () => {
  it('默认截断超宽单元格(长店名不撑爆整行)', () => {
    const t = table(['对手', '价格'], [
      ['维也纳酒店（5.0深化版平顶山卫东区万达广场店）', '¥250'],
    ]);
    const cells = t.split('\n')[2].split('|');
    // 店名单元格(第 1 个非空)应被截断
    assert.ok(displayWidth(cells[1].trim()) <= 22, `店名列应 <=22 宽,实为 ${displayWidth(cells[1].trim())}`);
    assert.match(t, /¥250/, '短列不受影响');
  });

  it('cellMax 可覆盖(需要完整文本时)', () => {
    const t = table(['a'], [['维也纳酒店（洛阳王城公园店）']], { cellMax: 0 });
    assert.match(t, /维也纳酒店（洛阳王城公园店）/, 'cellMax=0 视为不限制');
  });
});

describe('bullets 列表', () => {
  it('默认 - 前缀(Markdown 无序列表)', () => {
    assert.equal(bullets(['大床房 ¥352', '标间 ¥420']), '- 大床房 ¥352\n- 标间 ¥420');
  });

  it('支持缩进(用于卡片内层列表)', () => {
    assert.equal(bullets(['a', 'b'], { indent: 2 }), '  - a\n  - b');
  });

  it('过滤空项', () => {
    assert.equal(bullets(['a', '', null, 'b']), '- a\n- b');
  });
});

describe('card 卡片骨架', () => {
  it('完整卡片:标题行带门店名 + 分隔线 + 摘要 + 分段 + 页脚', () => {
    const out = card({
      icon: '📊',
      title: '价格总览',
      subtitle: '汉庭·郑州测试店',
      summary: ['今日最低  ¥352'],
      sections: [{ title: '房型明细', lines: ['大床房  ¥352'] }],
      footer: '💡 回复「库存」看房态',
    });
    assert.equal(out, [
      '📊 价格总览 · 汉庭·郑州测试店',
      '─'.repeat(20),
      '今日最低  ¥352',
      '',
      '房型明细',
      '大床房  ¥352',
      '',
      '💡 回复「库存」看房态',
    ].join('\n'));
  });

  it('可省略 subtitle/summary/sections/footer', () => {
    assert.equal(card({ icon: '✅', title: '已解绑' }), '✅ 已解绑');
  });

  it('无 icon 时不产生前导空格', () => {
    assert.equal(card({ title: '提示', summary: ['一行'] }), '提示\n────\n一行'.replace('────', '─'.repeat(20)));
  });

  it('section 支持无标题的纯行块', () => {
    const out = card({ title: 'T', sections: [{ lines: ['只有行'] }] });
    assert.equal(out, `T\n${'─'.repeat(20)}\n只有行`);
  });
});

describe('truncateLines 行数兜底', () => {
  it(`超过 ${MAX_LINES} 行时截断并追加提示`, () => {
    // 60 行:远超上限,验证截断+追加提示(上限 30 时 30 行不再超限,故用 60)
    const long = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 行`).join('\n');
    const out = truncateLines(long);
    const lines = out.split('\n');
    assert.equal(lines.length, MAX_LINES + 1);
    assert.match(lines[lines.length - 1], /详情/);
  });

  it('未超限原样返回', () => {
    assert.equal(truncateLines('a\nb'), 'a\nb');
  });
});
