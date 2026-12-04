// backend/test/liveAdviceRoute.test.mjs
// 测试：首屏监控详情接口解耦 LLM 同步调用，新增 live-advice 实时按需计算接口
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const monitorSrc = readFileSync(new URL('../src/routes/monitor.mjs', import.meta.url), 'utf8');
const aiAdviceLlmSrc = readFileSync(new URL('../src/services/aiAdviceLlm.mjs', import.meta.url), 'utf8');

describe('监控详情建议解耦契约检查', () => {
  it('GET /detail/:hotelId 主接口内不再直接 await applyLlmAdviceIfEnabled（彻底杜绝首屏卡顿）', () => {
    // 截取 GET /detail/:hotelId 到 POST /detail/:hotelId/live-advice 之间的处理函数主体
    const getDetailBlock = monitorSrc.slice(
      monitorSrc.indexOf("router.get('/detail/:hotelId'"),
      monitorSrc.indexOf("router.post('/detail/:hotelId/live-advice'")
    );
    // 确保不再包含对远程/大模型的同步 await applyLlmAdviceIfEnabled 阻塞调用
    assert.doesNotMatch(
      getDetailBlock,
      /await\s+applyLlmAdviceIfEnabled\s*\(/,
      '首屏 GET /detail 接口绝不能同步 await 阻塞大模型！'
    );
  });

  it('提供了独立且安全的 live-advice 实时计算路由 POST /detail/:hotelId/live-advice', () => {
    assert.match(
      monitorSrc,
      /router\.post\('\/detail\/:hotelId\/live-advice'/,
      '必须提供专用的 POST /detail/:hotelId/live-advice 实时请求入口'
    );
  });

  it('aiAdviceLlm.mjs 导出了 getCachedRangeAdviceOnly 仅读缓存/不跑 LLM 的轻量函数', () => {
    assert.match(
      aiAdviceLlmSrc,
      /export\s+async\s+function\s+getCachedRangeAdviceOnly\s*\(/,
      '必须导出仅读缓存的纯本地函数'
    );
  });
});
