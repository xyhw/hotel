// Setup 类文案智能化 v2 守护:绑定/切换/解绑/播报模式/告警设置/配对
// 规范:完成态回复 = 确认 + 影响说明 + 下一步引导,三要素缺一不可。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(dirname, '../src/aibot/commandRouter.mjs'), 'utf8');

// 从源码中提取 handleAibotCommand 函数体,断言 setup 文案结构
const handler = src.match(/export async function handleAibotCommand[\s\S]*?\n}/)[0];

describe('文案智能化 v2:群 setup 指令', () => {
  it('绑定成功应带影响说明与下一步', () => {
    assert.match(handler, /已绑定「\$\{hotelLabel\}」/, '确认句应保留');
    assert.match(handler, /回复「概览」一屏看今日情况/, '应引导概览');
  });

  it('切换门店应说明影响范围', () => {
    const fn = src.match(/case 'switch': \{[\s\S]*?\n      \}/)[0];
    assert.match(fn, /后续不带序号的查询都会针对这家门店/, '影响说明应保留');
  });

  it('解绑应告知剩余状态与恢复路径', () => {
    const fn = src.match(/case 'unbind': \{[\s\S]*?\n      \}/)[0];
    assert.match(fn, /已解绑/, '确认句应保留');
    assert.match(fn, /生成新口令/, '恢复路径应保留');
  });

  it('未绑定提示应含三步引导', () => {
    assert.match(handler, /本群尚未绑定酒店/, '场景说明应保留');
    assert.match(handler, /生成口令/, '三步引导应含口令步骤');
  });
});

describe('文案智能化 v2:单聊 setup', () => {
  it('配对成功应带能力预告与下一步', () => {
    const fn = src.match(/配对成功！[\s\S]*?\.join\('\\n'\),/)[0];
    assert.match(fn, /全部门店/, '应引导全部门店');
    assert.match(fn, /告警|建议/, '应预告查询能力');
  });

  it('告警设置完成态应解释模式语义', () => {
    assert.match(src, /已切换为「群 \+ 私聊」/, '双通道模式语义应保留');
    assert.match(src, /已切换为「仅私聊」/, '仅私聊模式语义应保留');
  });

  it('下钻越界提示应告知如何恢复列表', () => {
    assert.match(src, /序号超出范围（共 \$\{sess\.rows\.length\} 家），回复「全部门店」可重新查看/, '越界恢复路径应保留');
  });
});
