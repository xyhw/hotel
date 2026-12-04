// backend/test/h5LiveAdviceUi.test.mjs
// TDD：H5 工作台「AI 建议」卡片 —— 数据基准时间 + 实时分析按钮 + AI版/规则版区分
//
// 用户需求（首屏治理的最后一环）：
// 1. 首屏秒开：直接展示已生成的建议，并**明确标注数据基准时间**
// 2. 用户可点「⚡ 实时分析」主动触发现场计算，期间有明确进度提示
// 3. AI 生成版与规则版必须可区分（绝不用规则版冒充 AI 建议）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const monitorSvc = readFileSync(new URL('../../frontend-h5/src/services/monitor.ts', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('../../frontend-h5/src/pages/HotelWorkspace.vue', import.meta.url), 'utf8');

describe('H5 实时分析接口', () => {
  it('monitor.ts 提供 requestLiveAdvice，走 POST live-advice', () => {
    assert.match(monitorSvc, /export async function requestLiveAdvice/, '缺少实时分析调用函数');
    assert.match(monitorSvc, /\/live-advice/, '必须调用后端 live-advice 接口');
    assert.match(monitorSvc, /method:\s*'post'|\.post\(/, '必须用 POST（会产生 LLM 调用）');
  });
});

describe('H5 工作台 AI 建议卡片', () => {
  it('展示建议内容（裁决/动作/步骤/观察哨）', () => {
    for (const kw of ['adviceCard', 'summary', 'steps', 'watch']) {
      assert.ok(workspace.includes(kw), `工作台缺少「${kw}」→ AI 建议卡片不完整`);
    }
  });

  it('必须展示数据基准时间（用户要知道建议基于哪个时间点算的）', () => {
    assert.match(workspace, /dataSourceText|dataSlot/, '缺少数据基准时间展示');
  });

  it('必须区分 AI 生成版与规则版（不得冒充）', () => {
    assert.match(workspace, /llmMeta/, '缺少 llmMeta 判断');
    assert.match(workspace, /AI 生成|实时生成|规则建议|规则提示/, '缺少 AI/规则版标识文案');
  });

  it('提供「实时分析」按钮并在计算中给出明确进度提示', () => {
    assert.match(workspace, /实时分析/, '缺少实时分析按钮');
    assert.match(workspace, /正在.*分析|分析中|计算中/, '计算期间必须有进度提示');
    assert.match(workspace, /requestLiveAdvice/, '按钮应调用实时分析接口');
  });

  it('实时分析结果要回写卡片（不是只弹个 toast）', () => {
    assert.match(workspace, /liveAdvice/, '缺失实时结果状态');
  });
});

describe('跨日空窗兜底', () => {
  it('detail 接口在今日无采集时回退历史记录并标注 dataFallbackFrom', () => {
    const src = readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8');
    const idx = src.indexOf("router.get('/detail/:hotelId'");
    const block = src.slice(idx, src.indexOf("router.post('/detail/:hotelId/live-advice'"));
    assert.match(block, /dataFallbackFrom/, '需回退到历史记录，避免每天早上空白卡片');
  });

  it('前端提示回退日期，不隐瞒数据不是今天的', () => {
    assert.match(readFileSync(new URL('../../frontend-h5/src/pages/HotelWorkspace.vue', import.meta.url), 'utf8'),
      /今日尚未采集|dataFallbackFrom/, '必须在界面标注实际数据日期');
  });
});
