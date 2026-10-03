// 单聊路由:deps 契约 + handleSingleChat 行为。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDbDepsFromModels } from '../src/aibot/daemon.mjs';

describe('单聊 deps 契约', () => {
  // 最小模型桩:本任务只验 deps 形状与降级,不连库
  const stubModels = {
    Alert: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) },
    ScrapeRecord: { findOne: () => ({ sort: () => ({ lean: async () => null }) }) },
    MonitorList: { find: () => ({ sort: () => ({ lean: async () => [] }) }) },
    AibotBot: { findById: () => ({ select: () => ({ lean: async () => null }) }), findOne: () => ({ select: () => ({ lean: async () => null }) }) },
    AibotBinding: {},
    AibotIdentity: {
      findOne: () => ({ lean: async () => null }),
      updateOne: async () => ({ modifiedCount: 1 }),
    },
  };

  it('deps 暴露单聊所需的 identity 方法', () => {
    const deps = buildDbDepsFromModels(stubModels);
    assert.equal(typeof deps.findIdentity, 'function');
    assert.equal(typeof deps.activateIdentity, 'function');
    assert.equal(typeof deps.listAllHotelsOverview, 'function');
  });

  it('findIdentity 无记录时返回 null', async () => {
    const deps = buildDbDepsFromModels(stubModels);
    const r = await deps.findIdentity('bot1', 'zhangsan');
    assert.equal(r, null);
  });
});