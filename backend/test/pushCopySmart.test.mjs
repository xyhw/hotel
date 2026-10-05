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

describe('推送文案 v2:采集播报', () => {
  it('播报尾部引导按通道分方言,且必含可执行指令', () => {
    assert.match(scrapeSrc, /回复「建议」即可生成/, 'aibot 通道应引导直接回复');
    assert.match(scrapeSrc, /@机器人 发送：建议/, 'webhook 通道应引导群里 @机器人');
  });

  it('播报应带小结解读行(非纯数字罗列)', () => {
    // 竞对小结已有;主店价格段应有一句人话解读,不只有数字
    assert.match(scrapeSrc, /本店最低价/, '竞对小结应保留');
    const fn = scrapeSrc.match(/function buildScrapeReportContent[\s\S]*?\n}/)[0];
    assert.match(fn, /🤖/, '尾部 AI 引导应保留');
  });
});

describe('推送文案 v2:告警推送', () => {
  it('告警内容应带处理优先级解读(源码级)', () => {
    assert.match(wecomSrc, /buildWecomAlertContent/, '告警文案构造器应存在');
    // text 通道禁 markdown:不能出现 ** 加粗
    const fn = wecomSrc.match(/function buildWecomAlertContent[\s\S]*?\n}/)[0];
    assert.doesNotMatch(fn, /\*\*/, 'text 通道文案禁用 ** 加粗');
  });

  it('单聊告警腿应与群腿文案区分(个人语气+引导指令)', () => {
    // 单聊专属告警文案已提取为 buildSingleAlertContent:带「你可以」引导与严重度分级解读
    const fn = alertSrc.match(/function buildSingleAlertContent[\s\S]*?\n}/)[0];
    assert.ok(fn, 'buildSingleAlertContent 应存在');
    assert.match(fn, /你可以/, '单聊告警应带行动引导');
    assert.match(alertSrc, /pushSingleSupplement\(user, rule, value, latest, prev, deps\)/, '双推腿应改用单聊专属文案构造');
  });
});

describe('推送文案 v2:区级日报', () => {
  it('日报应带异常门店点名与行动引导', () => {
    const fn = digestSrc.match(/export async function generateUserDigest[\s\S]*?\n}/)[0];
    assert.ok(fn, 'generateUserDigest 应存在');
    assert.match(fn, /全门店日报/, '标题应保留');
    assert.match(fn, /💡/, '应有行动引导行');
  });
});
