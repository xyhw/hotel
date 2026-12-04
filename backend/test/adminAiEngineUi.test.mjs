// backend/test/adminAiEngineUi.test.mjs
// TDD：管理后台「AI 配置」单一整合区块（主引擎 + 全部备选模型字段配齐 + 建议子配置）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vueSrc = readFileSync(new URL('../../frontend-h5/src/components/AiEngineConfig.vue', import.meta.url), 'utf8');
const adminSvc = readFileSync(new URL('../../frontend-h5/src/services/admin.ts', import.meta.url), 'utf8');
const settingsPage = readFileSync(new URL('../../frontend-h5/src/pages/AdminSettings.vue', import.meta.url), 'utf8');
const aiPage = readFileSync(new URL('../../frontend-h5/src/pages/AdminAiSettings.vue', import.meta.url), 'utf8');

describe('AI 配置：单一整合区块', () => {
  it('H5 两处入口共用同一组件（避免逻辑漂移）', () => {
    assert.match(settingsPage, /<AiEngineConfig\s*\/>/, '系统设置页应引用共享组件');
    assert.match(aiPage, /<AiEngineConfig\s*\/>/, '独立 AI 配置页应引用共享组件');
    assert.doesNotMatch(settingsPage, /AI 配置摘要/, '摘要卡已并入组件');
  });

  it('主引擎字段齐全：Provider/模型/端点/超时/输出上限/温度/Key/流式', () => {
    for (const [field, why] of [
      ['aiEngine.provider', 'Provider 缺失'],
      ['aiEngine.model', '模型缺失'],
      ['aiEngine.baseUrl', '端点缺失'],
      ['aiEngine.timeoutMs', '超时缺失'],
      ['aiEngine.maxTokens', '输出上限缺失'],
      ['aiEngine.temperature', '温度缺失'],
      ['aiEngine.apiKey', 'Key 缺失'],
      ['aiEngine.stream', '流式开关缺失'],
    ]) {
      assert.ok(vueSrc.includes(field), `主引擎 ${field} → ${why}`);
    }
  });

  it('备选模型字段全部配齐（Provider/模型/端点/Key/超时/输出上限）', () => {
    for (const [field, why] of [
      ['fb.provider', '备选 Provider 缺失（跨供应商时必需）'],
      ['fb.model', '备选模型缺失'],
      ['fb.baseUrl', '备选端点缺失'],
      ['fb.apiKey', '备选 Key 缺失'],
      ['fb.timeoutMs', '备选独立超时缺失'],
      ['fb.maxTokens', '备选独立输出上限缺失'],
    ]) {
      assert.ok(vueSrc.includes(field), `备选模型 ${field} → ${why}`);
    }
    assert.match(vueSrc, /v-for="\(fb, idx\) in aiEngine\.fallbacks"/, '备选应列表渲染');
    assert.match(vueSrc, /addFallback/, '应有添加备选');
    assert.match(vueSrc, /removeFallback/, '应有删除备选');
  });

  it('建议类型子配置（Point/Range 启用与缓存 TTL）可在同一页配置', () => {
    assert.match(vueSrc, /aiEngine\.pointAdvice\.enabled/, 'Point 建议启用开关缺失');
    assert.match(vueSrc, /aiEngine\.pointAdvice\.cacheTtlSec/, 'Point 缓存 TTL 缺失');
    assert.match(vueSrc, /aiEngine\.rangeAdvice\.enabled/, 'Range 建议启用开关缺失');
    assert.match(vueSrc, /aiEngine\.rangeAdvice\.cacheTtlSec/, 'Range 缓存 TTL 缺失');
  });

  it('保存时提交 pointAdvice/rangeAdvice（不回传 promptVersion，避免覆盖后台值）', () => {
    assert.match(vueSrc, /pointAdvice:/, 'payload 应含 pointAdvice');
    assert.match(vueSrc, /rangeAdvice:/, 'payload 应含 rangeAdvice');
    // promptVersion 不进 UI，保存时不得出现 promptVersion 赋值
    assert.doesNotMatch(vueSrc, /promptVersion:\s*['"]/, '界面不得硬编码/覆盖 promptVersion');
  });

  it('Key 输入留空 = 保持原值（安全语义）', () => {
    assert.match(vueSrc, /留空保持不变/, '应提示 Key 留空语义');
  });

  it('admin.ts 提供 saveAiAdviceConfig 并走现有接口', () => {
    assert.match(adminSvc, /saveAiAdviceConfig/, '缺少保存函数');
    assert.match(adminSvc, /post\('\/api\/admin\/ai-advice-config'/, '必须走现有管理员接口');
    assert.match(adminSvc, /pointAdvice/, 'payload 类型应含 pointAdvice');
    assert.match(adminSvc, /rangeAdvice/, 'payload 类型应含 rangeAdvice');
  });

  it('界面不得硬编码任何模型名/端点（引擎清单只能来自后台配置）', () => {
    assert.doesNotMatch(vueSrc, /glm-5\.3-flash|gpt-5\.6-luna|deepseek-v4\.1|99998\.shop|hybgzs\.com/, '禁止硬编码模型名/端点');
  });
});

describe('DTO 回显完整性（防止界面加载后把开关写回关闭）', () => {
  it('toAiEngineAdminDto 必须回显 stream，否则保存时会把流式写回 false', async () => {
    const { toAiEngineAdminDto } = await import('../src/services/aiEngineConfig.mjs');
    const dto = toAiEngineAdminDto({ enabled: true, model: 'm', baseUrl: 'u', apiKey: 'k', stream: true, timeoutMs: 120000, maxTokens: 8192 });
    assert.equal(dto.stream, true, 'stream 必须在 DTO 中回显');
    assert.equal(dto.timeoutMs, 120000);
    assert.equal(dto.maxTokens, 8192);
  });
});

describe('配置字段白名单完整性（防字段被静默丢弃）', () => {
  it('migrateLegacyAiConfig 必须透传全部可配字段（漏一个 = 该字段永久失效）', () => {
    const src = readFileSync(new URL('../src/services/aiEngineConfig.mjs', import.meta.url), 'utf8');
    const idx = src.indexOf('function migrateLegacyAiConfig');
    const body = src.slice(idx, src.indexOf('export async function getAiEngineConfig'));
    for (const field of ['enabled', 'provider', 'baseUrl', 'apiKey', 'model', 'temperature', 'maxTokens', 'timeoutMs', 'stream', 'fallbackToRules', 'outputMode', 'pointAdvice', 'rangeAdvice', 'fallbacks']) {
      assert.match(body, new RegExp(`${field}:\\s*[!\\s]*value\\.${field}`), `migrateLegacyAiConfig 漏了 ${field} → 该字段会被静默丢弃`);
    }
  });
});
