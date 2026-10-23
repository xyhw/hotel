// aiEngineConfig（2026-10-19）：promptVersion 语义回归——「可选钉住，否则跟随注册表」。
// 背景 bug：配置层默认值写死 'v1'，把注册表升的 v2 短路了 → 改提示词但缓存 key 不变，
// 旧 rangeAdvice 缓存（600s TTL）继续命中，注册表「改版本自动失效缓存」的设计被架空。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeAiEngineConfig,
  toAiEngineAdminDto,
} from '../src/services/aiEngineConfig.mjs';
import { getAdvicePromptId, getPrompt } from '../src/services/promptRegistry.mjs';

describe('aiEngineConfig promptVersion 跟随注册表', () => {
  it('未显式钉住时，子配置 promptVersion 为空字符串，让 aiAdviceLlm 回退注册表版本', () => {
    const cfg = normalizeAiEngineConfig({});
    assert.equal(cfg.pointAdvice.promptVersion, '');
    assert.equal(cfg.rangeAdvice.promptVersion, '');
  });

  it('显式钉住时保留原值（Admin 可锁老版本做灰度）', () => {
    const cfg = normalizeAiEngineConfig({
      pointAdvice: { promptVersion: 'v1' },
      rangeAdvice: { promptVersion: 'v9' },
    });
    assert.equal(cfg.pointAdvice.promptVersion, 'v1');
    assert.equal(cfg.rangeAdvice.promptVersion, 'v9');
  });

  it('Admin 视图显示生效版本（未钉住 → 注册表当前版本）', () => {
    const dto = toAiEngineAdminDto(normalizeAiEngineConfig({}));
    const registryVersion = getPrompt(getAdvicePromptId())?.version;
    assert.ok(registryVersion, '注册表应有版本号');
    assert.equal(dto.pointAdvice.promptVersion, registryVersion);
    assert.equal(dto.rangeAdvice.promptVersion, registryVersion);
  });

  it('Admin 视图钉住时显示钉住值而非注册表值', () => {
    const dto = toAiEngineAdminDto(normalizeAiEngineConfig({
      pointAdvice: { promptVersion: 'v1' },
    }));
    assert.equal(dto.pointAdvice.promptVersion, 'v1');
  });
});
