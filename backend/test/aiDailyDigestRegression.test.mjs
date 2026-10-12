// 全门店日报 digest 双 bug 回归守护：
// A. 门店名取 MonitorList.name（旧代码取不存在的 hotelName 字段 → 显示 hotelId）
// B. 「当日一次」门控 action 必须与写入 action 一致（旧代码门控查 push、写 digest → 门控形同虚设，14 点后每采必发）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/services/aiDailyReportService.mjs', import.meta.url), 'utf8');
const fn = src.match(/export async function generateUserDigest[\s\S]*?\n}/)?.[0] || '';

describe('generateUserDigest 双 bug 回归守护', () => {
  it('A: 门店名不得再读 MonitorList 上不存在的 hotelName 字段（应读 name）', () => {
    assert.ok(fn, 'generateUserDigest 应存在');
    assert.equal(fn.includes('m.hotelName'), false, '禁止 m.hotelName：MonitorList 字段是 name，hotelName 恒 undefined 会让日报显示门店 id');
    assert.ok(fn.includes('m.name || m.hotelId'), '应使用 m.name || m.hotelId 兜底');
  });

  it('B1: 门控查询与写入必须使用同一个 action（否则 countTodayPush 永远查到 0，门控失效）', () => {
    // 门控查询: countTodayPush(userId, '__digest__', ...) 走 defaultDeps 的 action: 'ai_daily_report.push'
    // 写入: logOp({ action: 'ai_daily_report.digest' }) —— 两边 action 不一致 = 门控永远放行
    const writeActionMatch = fn.match(/action:\s*'([^']+)'/g) || [];
    const writeActions = writeActionMatch.map((s) => s.match(/'([^']+)'/)?.[1]).filter(Boolean);
    assert.equal(writeActions.length, 1, 'digest logOp 应只有一个 action');
    assert.equal(writeActions[0], 'ai_daily_report.push', '写入 action 必须与 countTodayPush 查询的 ai_daily_report.push 一致，靠 __digest__ 哨兵 target 隔离');
  });

  it('B2: 单店日报 generateDailyReport 的 monitor 兜底同样读 name', () => {
    const single = src.match(/export async function generateDailyReport[\s\S]*?\n  } catch/)?.[0] || '';
    assert.ok(single, 'generateDailyReport 应存在');
    assert.equal(single.includes("monitor?.hotelName"), false, '禁止 monitor?.hotelName：MonitorList lean 文档无 hotelName 字段');
    assert.ok(single.includes("monitor?.name"), 'monitor 兜底应读 .name');
  });
});
