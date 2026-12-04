// backend/test/adminFallbackConfig.test.mjs
// TDD：管理员接口支持配置兜底引擎（含各自超时）
//
// 背景（2026-10-31）：engineRouter 已支持每个兜底引擎独立 timeoutMs，
// 但管理员保存接口 /ai-advice-config 根本没接收 fallbacks 字段，
// 运营无法从后台配置「主引擎长超时 + 兜底引擎快速失败」，只能改数据库。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toAiEngineAdminDto } from '../src/services/aiEngineConfig.mjs';

const adminSrc = readFileSync(new URL('../src/routes/admin/ai.mjs', import.meta.url), 'utf8');

describe('管理员兜底引擎配置', () => {
  it('保存接口接收 fallbacks 字段（否则运营无法配置兜底超时）', () => {
    const saveIdx = adminSrc.indexOf("opLog('settings.ai_advice.save'");
    const saveBlock = adminSrc.slice(saveIdx, saveIdx + 1800);
    assert.match(saveBlock, /fallbacks/, '保存接口必须接收并透传 fallbacks');
  });

  it('保存接口通过 normalizeFallbackEngines 校验兜底项（防脏数据写库）', () => {
    const saveIdx = adminSrc.indexOf("opLog('settings.ai_advice.save'");
    const saveBlock = adminSrc.slice(saveIdx, saveIdx + 1800);
    assert.match(saveBlock, /normalizeFallbackEngines/, '必须做结构归一化，避免非法项进入配置');
  });

  it('配置 DTO 输出兜底列表，但 apiKey 只回是否已设置（不回明文）', () => {
    const dto = toAiEngineAdminDto({
      enabled: true,
      provider: 'openai-compatible',
      model: 'm',
      baseUrl: 'https://p.example/v1',
      apiKey: 'k',
      timeoutMs: 25000,
      maxTokens: 4096,
      fallbacks: [
        { provider: 'openai-compatible', baseUrl: 'https://f1.example/v1', apiKey: 'secret-key-1', model: 'fast-1', timeoutMs: 8000 },
      ],
    });
    assert.ok(Array.isArray(dto.fallbacks), 'DTO 必须输出 fallbacks');
    assert.equal(dto.fallbacks.length, 1);
    const f = dto.fallbacks[0];
    assert.equal(f.model, 'fast-1');
    assert.equal(f.timeoutMs, 8000, '必须回显各自超时，否则后台无法展示/编辑');
    assert.equal(f.baseUrl, 'https://f1.example/v1');
    assert.equal(f.apiKeySet, true);
    assert.equal('apiKey' in f, false, '严禁回传明文 apiKey');
  });
});
