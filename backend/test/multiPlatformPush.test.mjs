// 双平台并存时，私聊通知必须发到「所有」已配对平台。
//
// 真实缺口（2026-10-17 验证发现）：
//   H5 页面文案承诺「企微和飞书都能收到你的告警了」，实现却只推一条——
//   findActiveUserIdentity 按 updatedAt 倒序取最新一条，用户同时有企微+飞书身份时，
//   只有最后配的那个平台能收到，另一个平台永远收不到，而用户以为双通道都在工作。
//
// 语义约定：
//   - 全部平台成功 → success:true, channels 含全部
//   - 部分成功 → success:true, partial:true, 失败的平台进 failures（不影响已成功的）
//   - 全部失败 → success:false（交给出站重试队列处理，不能静默丢）
//   - 一个都没配对 → skipped:no_private_identity（不重试）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { pushAlertNotification } from '../src/services/alertService.mjs';

const baseUser = {
  _id: 'u1',
  plan: 'enterprise',
  alertPushMode: 'private',
};

const rule = {
  _id: 'r1',
  metric: 'price_change_pct',
  name: '价格大幅下跌',
  severity: 'high',
  operator: 'gte',
  threshold: 15,
};
const latest = { hotelId: 'ctrip:1', hotelName: '喜鹊倾城', minPrice: 268 };
const prev = { minPrice: 328 };

function makeDeps(identities, sender) {
  return {
    findActiveBindingByHotel: async () => null,
    getPlanDefinition: async () => ({ wecomGroupNotifyEnabled: true }),
    findActiveIdentities: async () => identities,
    // 兼容单条读取（历史路径）
    findActiveIdentity: async () => identities[0] || null,
    sendAibotUserMsg: sender,
  };
}

describe('双平台私聊推送（企微 + 飞书并存）', () => {
  it('两个平台都配了 → 两个平台各发一条', async () => {
    const identities = [
      { platform: 'wecom', botId: 'bot-1', wecomUserid: 'u-wecom' },
      { platform: 'feishu', appId: 'cli_x', openId: 'ou_y' },
    ];
    const sent = [];
    const deps = makeDeps(identities, async (target) => {
      sent.push(target);
      return { ok: true };
    });

    const result = await pushAlertNotification({ ...baseUser }, rule, -18.3, latest, prev, deps);

    assert.equal(sent.length, 2, '双平台必须各发一条，不能只发最新的一条');
    assert.deepEqual(
      sent.map((t) => (t.appId ? 'feishu' : 'wecom')).sort(),
      ['feishu', 'wecom'],
    );
    assert.equal(result.success, true);
    assert.deepEqual([...(result.channels || [])].sort(), ['feishu', 'wecom']);
  });

  it('一个平台失败一个成功 → 仍算成功，但标出失败平台', async () => {
    const identities = [
      { platform: 'wecom', botId: 'bot-1', wecomUserid: 'u-wecom' },
      { platform: 'feishu', appId: 'cli_x', openId: 'ou_y' },
    ];
    const deps = makeDeps(identities, async (target) => (
      target.appId ? { ok: false, error: '飞书限流' } : { ok: true }
    ));

    const result = await pushAlertNotification({ ...baseUser }, rule, -18.3, latest, prev, deps);

    assert.equal(result.success, true, '至少一个平台送达成功即算成功');
    assert.equal(result.partial, true);
    assert.deepEqual(result.channels, ['wecom']);
    assert.ok(
      (result.failures || []).some((f) => f.platform === 'feishu'),
      '失败平台要能查到，便于排障与重试',
    );
  });

  it('全部平台失败 → success:false（不能静默丢弃）', async () => {
    const identities = [
      { platform: 'wecom', botId: 'bot-1', wecomUserid: 'u-wecom' },
      { platform: 'feishu', appId: 'cli_x', openId: 'ou_y' },
    ];
    const deps = makeDeps(identities, async () => ({ ok: false, error: '网络不可达' }));

    const result = await pushAlertNotification({ ...baseUser }, rule, -18.3, latest, prev, deps);

    assert.equal(result.success, false);
    assert.ok((result.failures || []).length === 2, '两个平台的失败都要记录');
  });

  it('只配了一个平台时行为不变（向后兼容）', async () => {
    const identities = [{ platform: 'feishu', appId: 'cli_x', openId: 'ou_y' }];
    const sent = [];
    const deps = makeDeps(identities, async (target) => {
      sent.push(target);
      return { ok: true };
    });

    const result = await pushAlertNotification({ ...baseUser }, rule, -18.3, latest, prev, deps);

    assert.equal(sent.length, 1);
    assert.equal(result.success, true);
    assert.deepEqual(result.channels, ['feishu']);
  });

  it('未配对任何平台 → skipped，不重试', async () => {
    const deps = makeDeps([], async () => ({ ok: true }));
    const result = await pushAlertNotification({ ...baseUser }, rule, -18.3, latest, prev, deps);
    assert.equal(result.success, false);
    assert.equal(result.skipped, 'no_private_identity');
  });
});
