// 推送文案智能化 v2 守护测试:采集播报 / 告警推送 / 区级日报
// 三段式(数据 → 解读 → 行动)在推送侧的落地形态:
//  • 播报:数字带方向与解读,尾引可执行指令
//  • 告警:严重度分级解读 + 明确下一步
//  • 日报:全区概览 → 异常点名 → 行动引导
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => fs.readFileSync(path.join(dirname, rel), 'utf8');
const alertSrc = readSrc('../src/services/alertService.mjs');
const wecomSrc = readSrc('../src/services/wecomBotService.mjs');
const scrapeSrc = readSrc('../src/services/scrapeReportService.mjs');
const digestSrc = readSrc('../src/services/aiDailyReportService.mjs');

describe('推送文案 v3:采集播报(收益管理白话)', () => {
  it('播报尾部引导按通道分方言,且必含可执行指令', () => {
    assert.match(scrapeSrc, /回复「建议」即可生成/, 'aibot 通道应引导直接回复');
    assert.match(scrapeSrc, /@机器人 发送：建议/, 'webhook 通道应引导群里 @机器人');
  });

  it('竞对小结用绝对金额口径,不用百分比', () => {
    assert.match(scrapeSrc, /比对手平均水平[贵便宜]+ ¥/, '小结应为金额口径');
    const fn = scrapeSrc.match(/function buildScrapeReportContent[\s\S]*?\n}/)[0];
    assert.doesNotMatch(fn, /高于.*%|低于.*%/, '小结不再用百分比');
    assert.match(fn, /🤖/, '尾部 AI 引导应保留');
  });

  it('竞对逐行用「比我们贵/便宜 ¥X」白话', () => {
    const fn = scrapeSrc.match(/function buildScrapeReportContent[\s\S]*?\n}/)[0];
    assert.match(fn, /比我们贵 ¥|比我们便宜 ¥/, '逐行价差应为白话金额');
  });
});

describe('推送文案 v3:告警推送(收益管理白话)', () => {
  it('告警内容应带处理优先级解读(源码级)', () => {
    assert.match(wecomSrc, /buildWecomAlertContent/, '告警文案构造器应存在');
    // text 通道禁 markdown:不能出现 ** 加粗
    const fn = wecomSrc.match(/function buildWecomAlertContent[\s\S]*?\n}/)[0];
    assert.doesNotMatch(fn, /\*\*/, 'text 通道文案禁用 ** 加粗');
  });

  it('单聊告警腿白话解读 + 「这么做」引导', () => {
    const fn = alertSrc.match(/function buildSingleAlertContent[\s\S]*?\n}/)[0];
    assert.ok(fn, 'buildSingleAlertContent 应存在');
    assert.match(fn, /这么做/, '单聊告警应带「这么做」行动引导');
    // 白话措辞在 SEVERITY_HINT 常量(函数体外部),对整个源文件断言
    assert.match(alertSrc, /建议马上处理|不急但别拖|有空再看/, '严重度解读应为白话');
    assert.match(alertSrc, /pushSingleSupplement\(user, rule, value, latest, prev, deps\)/, '双推腿应改用单聊专属文案构造');
  });
});

describe('推送文案 v3:区级日报', () => {
  it('日报应带异常门店点名与行动引导', () => {
    const fn = digestSrc.match(/export async function generateUserDigest[\s\S]*?\n}/)[0];
    assert.ok(fn, 'generateUserDigest 应存在');
    assert.match(fn, /全门店日报/, '标题应保留');
    assert.match(fn, /这么做/, '应有「这么做」行动引导');
  });
});
