// backend/test/scrapeQueueSticky.test.mjs
// ctrip 调度粘性聚合（2026-10-28 反爬加固收尾）：
//   ctrip 单浏览器单 session，profileDir 变化 = 整个浏览器冷启动（closeCtripBrowser + 重启 3~6s）。
//   用户 A/B 任务按 queuedAt 交错时，浏览器被反复杀起——慢 + 频繁启停是风控可见行为。
//   方案：_claimNextJob 对 ctrip 优先取「当前活跃 profile 归属用户」的最早任务（粘性），
//   该用户无任务时回落全局排序（自带多用户轮转错峰）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { _claimNextJob, _setTestModel } from '../src/services/scrapeQueue.mjs';
import { getActiveProfileUserId, _setActiveProfileDirForTest } from '../src/lib/ctrip-browser.mjs';
import { CTRIP_PROFILES_BASE_DIR } from '../src/lib/ctrip-session.mjs';

// 记录每次 findOneAndUpdate 收到的查询条件
function mkModel() {
  const calls = [];
  const model = {
    async findOneAndUpdate(query, _update, opts) {
      calls.push({ query, opts });
      // 返回 null 模拟无任务
      return null;
    },
    _calls: calls,
  };
  return model;
}

const CTRIP_PROFILES_BASE = CTRIP_PROFILES_BASE_DIR;

describe('getActiveProfileUserId：从活跃 profileDir 派生归属用户', () => {
  it('per-user profile → userId；系统 profile / 未启动 → 空', () => {
    assert.equal(getActiveProfileUserId(), '', '未启动浏览器时空串');
    _setActiveProfileDirForTest(`${CTRIP_PROFILES_BASE}/69c7b5806a0c0fc214ce8bff`);
    assert.equal(getActiveProfileUserId(), '69c7b5806a0c0fc214ce8bff');
    _setActiveProfileDirForTest(CTRIP_PROFILES_BASE); // 系统 profile 的上级目录（非 per-user）
    assert.equal(getActiveProfileUserId(), '', '非 per-user 目录无归属用户');
    _setActiveProfileDirForTest(null);
    assert.equal(getActiveProfileUserId(), '');
  });
});

describe('_claimNextJob：ctrip 粘性聚合', () => {
  it('ctrip + 当前活跃用户 A → 查询条件限定 userId=A（免浏览器重启）', async () => {
    _setActiveProfileDirForTest(`${CTRIP_PROFILES_BASE}/user-A`);
    const model = mkModel();
    _setTestModel(model);

    await _claimNextJob('ctrip');
    const q = model._calls[0].query;
    assert.equal(q.providerId, 'ctrip');
    assert.equal(q.status, 'queued');
    assert.equal(q.userId, 'user-A', '粘性：优先取活跃用户的任务');
  });

  it('活跃用户无 queued 任务 → 回落全局排序（自带轮转）', async () => {
    _setActiveProfileDirForTest(`${CTRIP_PROFILES_BASE}/user-A`);
    const model = mkModel();
    // 第一次调用（粘性查询）返回 null，第二次（回落）返回任务
    model.findOneAndUpdate = async (query) => {
      model._calls.push({ query });
      if (query.userId) return null; // 粘性查询无任务
      return { _id: 'job-B', providerId: 'ctrip' }; // 全局回落拿到 B
    };
    _setTestModel(model);

    const job = await _claimNextJob('ctrip');
    assert.equal(job._id, 'job-B', '回落拿到其他用户的任务');
    assert.equal(model._calls.length, 2, '两次查询：先粘性后全局');
    assert.ok(!model._calls[1].query.userId, '回落查询不带 userId 限定');
  });

  it('无活跃浏览器（进程刚启动）→ 直接全局排序，不多查一次', async () => {
    _setActiveProfileDirForTest(null);
    const model = mkModel();
    _setTestModel(model);

    await _claimNextJob('ctrip');
    assert.equal(model._calls.length, 1, '无粘性目标时单次查询');
    assert.ok(!model._calls[0].query.userId);
  });

  it('非 ctrip provider（jinjiang/huazhu）不粘性，行为不变', async () => {
    _setActiveProfileDirForTest(`${CTRIP_PROFILES_BASE}/user-A`);
    const model = mkModel();
    _setTestModel(model);

    await _claimNextJob('jinjiang');
    assert.equal(model._calls.length, 1);
    assert.ok(!model._calls[0].query.userId, '锦江无浏览器 profile 概念，不加粘性');

    await _claimNextJob('huazhu');
    assert.ok(!model._calls[1].query.userId, '华住同样不加');
  });

  it('粘性与回落查询都用同一排序（priority desc, queuedAt asc）', async () => {
    _setActiveProfileDirForTest(`${CTRIP_PROFILES_BASE}/user-A`);
    const model = mkModel();
    _setTestModel(model);

    await _claimNextJob('ctrip');
    for (const c of model._calls) {
      assert.deepEqual(c.opts.sort, { priority: -1, queuedAt: 1 });
      assert.equal(c.opts.new, true);
    }
  });
});
