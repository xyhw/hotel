// 能力目录:帮助文案 / H5 说明书 / 文档三处的唯一事实来源。
// 本测试重点防「文案与实际能力漂移」:声明为已实现的意图,必须有路由处理。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  INTENTS,
  INTENT_GROUPS,
  getIntent,
  listImplementedIntents,
  listHelpIntents,
  renderHelpText,
  serializeCatalog,
} from '../src/aibot/catalog.mjs';
import { HANDLED_INTENT_KEYS } from '../src/aibot/commandRouter.mjs';

describe('catalog 结构完整性', () => {
  it('每个意图字段齐全且 key 唯一', () => {
    const keys = new Set();
    for (const it of INTENTS) {
      assert.ok(it.key, '缺少 key');
      assert.ok(!keys.has(it.key), `key 重复: ${it.key}`);
      keys.add(it.key);
      assert.ok(it.label, `${it.key} 缺少 label`);
      assert.ok(Array.isArray(it.aliases) && it.aliases.length, `${it.key} 缺少 aliases`);
      assert.ok(it.desc, `${it.key} 缺少 desc`);
      assert.ok(INTENT_GROUPS.some((g) => g.key === it.group), `${it.key} 的 group 非法: ${it.group}`);
      assert.equal(typeof it.implemented, 'boolean', `${it.key} 缺少 implemented 标记`);
    }
  });

  it('别名不跨意图重复(否则解析会歧义)', () => {
    const seen = new Map();
    for (const it of INTENTS) {
      for (const alias of it.aliases) {
        assert.ok(!seen.has(alias), `别名「${alias}」被 ${seen.get(alias)} 与 ${it.key} 同时占用`);
        seen.set(alias, it.key);
      }
    }
  });

  it('getIntent 按 key 取回定义,未知返回 null', () => {
    assert.equal(getIntent('price')?.key, 'price');
    assert.equal(getIntent('nope'), null);
  });
});

describe('catalog 与实际路由一致(防漂移)', () => {
  it('声明 implemented 的意图必须有路由处理', () => {
    const missing = listImplementedIntents()
      .map((it) => it.key)
      .filter((key) => !HANDLED_INTENT_KEYS.has(key));
    assert.deepEqual(missing, [], `以下意图标记为已实现但路由未处理: ${missing.join(', ')}`);
  });

  it('路由处理的意图必须在 catalog 有登记', () => {
    const known = new Set(INTENTS.map((it) => it.key));
    const unknown = [...HANDLED_INTENT_KEYS].filter((key) => !known.has(key));
    assert.deepEqual(unknown, [], `以下路由意图未登记进 catalog: ${unknown.join(', ')}`);
  });
});

describe('renderHelpText 群内帮助文案', () => {
  const text = renderHelpText();

  it('按分组渲染,已实现意图（除自引用项）均可见', () => {
    assert.match(text, /📊/);
    assert.match(text, /⚙️/);
    for (const it of listHelpIntents()) {
      assert.ok(text.includes(it.usage), `帮助文案缺少指令用法: ${it.usage}`);
    }
    assert.ok(listHelpIntents().length < listImplementedIntents().length, '帮助应剔除自引用项');
  });

  it('未实现的意图不出现在帮助里(避免引导到空功能)', () => {
    for (const it of INTENTS.filter((x) => !x.implemented)) {
      assert.ok(!text.includes(it.label), `未实现意图 ${it.key} 不应出现在帮助里`);
    }
  });

  it('帮助自身不自我引用,改为页脚提示', () => {
    assert.doesNotMatch(text, /^\s*•\s*帮助\s/m);
    assert.match(text, /菜单/);
  });

  it('行数受控(手机端可读)', () => {
    assert.ok(text.split('\n').length <= 18, `帮助文案过长: ${text.split('\n').length} 行`);
  });
});

describe('serializeCatalog H5 说明书数据', () => {
  it('返回可 JSON 化的全量意图与分组', () => {
    const data = serializeCatalog();
    assert.equal(data.intents.length, INTENTS.length);
    assert.equal(data.groups.length, INTENT_GROUPS.length);
    assert.doesNotThrow(() => JSON.stringify(data));
    const price = data.intents.find((x) => x.key === 'price');
    assert.ok(price.label && price.desc && Array.isArray(price.aliases));
  });
});
