// backend/test/adviceEngineChain.test.mjs
// TDD：引擎链纪律——超时也要用完后台配置的全部备选模型，绝不提前退规则版
//
// 用户拍板（2026-10-31）：
// 1. 必须用系统后台配置的 AI 模型链（主 + 备选），不允许系统外模型
// 2. 超时也要把备选模型用完 —— 引擎链是「尽力跑完全链」，不是「45 秒一到就放弃」
// 3. 之前的 withDeadline(45s) 在主引擎排队时会拦腰截断，备选模型永远轮不到 —— 必须修
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const llmSrc = readFileSync(new URL('../src/services/aiAdviceLlm.mjs', import.meta.url), 'utf8');
const monitorSrc = readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8');

describe('引擎链纪律：超时也要用完备选模型', () => {
  it('总时限必须 ≥ 主引擎超时 + 备选引擎数量 × 各自超时（否则链条被拦腰截断）', async () => {
    // 提取默认总时限计算逻辑：deadlineMs 缺省值必须显式覆盖全链
    assert.match(
      llmSrc,
      /calcChainDeadlineMs/,
      '必须有「链级时限」计算函数（主引擎 + 全部备选之和）'
    );
    // 全链默认值 = 主(120s) + 备选1(120s) + 备选2(120s) = 360s，至少要 300s 起
    const { calcChainDeadlineMs } = await import('../src/services/aiAdviceLlm.mjs');
    assert.equal(calcChainDeadlineMs({ timeoutMs: 120000, fallbacks: [{}, {}] }), 120000 * 3 + 10000);
    assert.equal(calcChainDeadlineMs({ timeoutMs: 25000, fallbacks: [] }), 25000 + 10000);
    assert.ok(calcChainDeadlineMs({ timeoutMs: 120000, fallbacks: [{}, {}] }) >= 300000, '生产配置下链级时限应 ≥300s');
  });

  it('live-advice 实时入口必须走链级时限（不许继承 45s 旧默认）', () => {
    const idx = monitorSrc.indexOf("router.post('/detail/:hotelId/live-advice'");
    const end = monitorSrc.indexOf("router.get('/jobs'", idx);
    const block = monitorSrc.slice(idx, end > idx ? end : idx + 6000);
    assert.match(block, /deadlineMs:\s*null/, 'live-advice 传 null → 服务层按引擎链计算全链时限');
    assert.match(block, /超时也要用完后台配置的全部备选模型/, '必须注明用户拍板的纪律');
  });

  it('withDeadline 超时后必须先走完整引擎链再谈兜底（规则版是最后防线）', () => {
    // withDeadline 包裹的是「整条引擎链」（callViaRouter 内部已含全部备选），
    // 因此时限只需 ≥ 全链时长；断言 deadline 包裹点位于 callViaRouter 外层。
    const callIdx = llmSrc.indexOf('await withDeadline(');
    const routerIdx = llmSrc.indexOf('callViaRouter(cfg,', callIdx);
    assert.ok(callIdx > -1 && routerIdx > callIdx, 'withDeadline 应包裹整条 callViaRouter 引擎链');
  });

  it('后台预热与实时入口都不得传「小于全链时长」的时限', () => {
    const warmIdx = monitorSrc.indexOf('async function warmRangeAdviceCache');
    const warmBlock = monitorSrc.slice(warmIdx, warmIdx + 3000);
    const wm = warmBlock.match(/deadlineMs:\s*(\d+)/);
    assert.ok(wm && Number(wm[1]) >= 300000, `预热时限应 ≥300s，实际 ${wm && wm[1]}`);
  });
});
