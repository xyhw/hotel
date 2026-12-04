// 提示词注册表（2026-10-19）：提示词集中化 + 版本化 + 与护栏共享长度契约
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  PROMPT_ADVICE_POINT,
  PROMPT_ADVICE_DIGEST,
  getPrompt,
  listPrompts,
  resolveSystemPrompt,
} from '../src/services/promptRegistry.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('提示词注册表', () => {
  it('已注册单店建议与晨报综合两份提示词', () => {
    const ids = listPrompts().map(p => p.id);
    assert.ok(ids.includes(PROMPT_ADVICE_POINT));
    assert.ok(ids.includes(PROMPT_ADVICE_DIGEST));
  });

  it('每份提示词带版本号与输出字段契约', () => {
    for (const p of listPrompts()) {
      assert.ok(p.version, `${p.id} 应有 version`);
      assert.ok(Array.isArray(p.outputFields) && p.outputFields.length, `${p.id} 应有 outputFields`);
      assert.ok(p.lengthLimits && typeof p.lengthLimits === 'object', `${p.id} 应有 lengthLimits`);
    }
  });

  it('单店建议提示词含关键约束（禁编造数字/禁术语/长度要求）', () => {
    const sys = getPrompt(PROMPT_ADVICE_POINT).system;
    assert.match(sys, /禁止凭空编造|禁止编造/);
    assert.match(sys, /去化|转化率|收益管理/);
    // 字数上限实质仍在（v2 起收进「输出四段论规范」章节，不再用「长度要求」字面标题）
    assert.match(sys, /不超过\s*70\s*字|不超过 70 字/);
    assert.match(sys, /actionData/);
  });

  it('晨报综合提示词要求跨店判断、不重复明细', () => {
    const sys = getPrompt(PROMPT_ADVICE_DIGEST).system;
    assert.match(sys, /跨店/);
    assert.match(sys, /不要重复/);
    assert.match(sys, /priorityHotelName/);
  });

  it('Admin 覆盖文本优先生效', () => {
    const custom = '自定义提示词内容';
    assert.equal(resolveSystemPrompt(PROMPT_ADVICE_POINT, { system: custom }), custom);
    // 无覆盖时回退注册表默认值
    assert.equal(resolveSystemPrompt(PROMPT_ADVICE_POINT, null), getPrompt(PROMPT_ADVICE_POINT).system);
    // 空字符串不算覆盖
    assert.equal(resolveSystemPrompt(PROMPT_ADVICE_POINT, { system: '   ' }), getPrompt(PROMPT_ADVICE_POINT).system);
  });

  it('未知 id 返回 null 而不是抛错', () => {
    assert.equal(getPrompt('nope.v9'), null);
    assert.equal(resolveSystemPrompt('nope.v9'), null);
  });

  it('aiAdviceLlm 已接入注册表（不再内联 systemPrompt 数组）', () => {
    const src = readSrc('../src/services/aiAdviceLlm.mjs');
    assert.match(src, /promptRegistry/);
    assert.match(src, /resolveSystemPrompt/);
    assert.doesNotMatch(src, /const systemPrompt = \[\s*'你是酒店收益管理分析助手/);
  });

  it('护栏长度上限与提示词契约一致（避免两处漂移）', () => {
    const p = getPrompt(PROMPT_ADVICE_POINT);
    assert.equal(p.lengthLimits.summary, 110);
    assert.equal(p.lengthLimits.action, 300);
  });
});
