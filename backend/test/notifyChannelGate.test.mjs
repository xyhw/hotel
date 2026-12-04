// 企微通道暂停开关接线守护（2026-11-05 用户拍板：后台关通道=全平台企微群通知停发，可随时恢复）
//
// 背景：企微群 webhook 是独立 HTTP 通道（直连 qyapi），不依赖 aibot 进程；
//   NOTIFY_CHANNELS 里 wecom_webhook/wecom_aibot 是 basic 通道，此前 canUseChannel 从未被
//   生产发送链路消费 → admin.channels 后台开关形同虚设。
// 接线点（统一收口，两处）：
//   ① alertService.pushViaAibot：群 webhook 发送前检查 isChannelEnabled('wecom_webhook')，
//      通道暂停时跳过群推送走纯私聊（飞书单聊不受影响——那是 feishu 通道语义）。
//   ② scrapeReportService.resolveReportChannel：通道暂停时直接返回 null（不发群播报）。
// 用户拍板语义：暂停=企微群通知全平台停发；恢复=改回 enabled:true 即时生效。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

describe('企微通道暂停开关（群推送链路）', () => {
  let orig;
  beforeEach(async () => {
    // 通道配置读取打桩：默认停用
    const mod = await import('../src/services/notifyChannels.mjs');
    orig = mod.isChannelEnabled;
  });

  it('wecom_webhook 通道停用 → pushViaAibot 跳过群 webhook 发送，走纯私聊', async () => {
    const { pushAlertNotification } = await import('../src/services/alertService.mjs');
    const calls = { groupWebhook: 0, single: 0 };
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b1', status: 'active', webhookKey: 'k1', chatid: 'c1', alertMode: 'both',
      }),
      findActiveIdentities: async () => [{ appId: 'a1', openId: 'ou1' }],
      getPlanDefinition: async () => ({ wecomGroupNotifyEnabled: true }),
      // 通道开关打桩：wecom_webhook 停用
      isChannelEnabled: async (code) => code !== 'wecom_webhook',
      sendWecomBotText: async () => { calls.groupWebhook += 1; return { success: true }; },
      sendAibotUserMsg: async () => { calls.single += 1; return { ok: true }; },
      findActiveUserIdentity: async () => ({ appId: 'a1', openId: 'ou1' }),
    };
    const r = await pushAlertNotification(
      { _id: 'u1', plan: 'enterprise', alertPushMode: 'both' },
      { metric: 'price_drop', severity: 'medium', name: '测试' },
      { minPrice: 100 },
      { hotelId: 'h1', hotelName: '测试店' },
      { minPrice: 120 },
      deps,
    );
    assert.equal(calls.groupWebhook, 0, '通道停用时不发群 webhook');
    assert.equal(calls.single, 1, '私聊照发');
  });

  it('wecom_webhook 通道启用（默认态）→ 群 webhook 正常发送（向后兼容）', async () => {
    const { pushAlertNotification } = await import('../src/services/alertService.mjs');
    const calls = { groupWebhook: 0, single: 0 };
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b1', status: 'active', webhookKey: 'k1', chatid: 'c1', alertMode: 'both',
      }),
      findActiveIdentities: async () => [{ appId: 'a1', openId: 'ou1' }],
      getPlanDefinition: async () => ({ wecomGroupNotifyEnabled: true }),
      isChannelEnabled: async () => true,
      sendWecomBotText: async () => { calls.groupWebhook += 1; return { success: true }; },
      sendAibotUserMsg: async () => { calls.single += 1; return { ok: true }; },
      findActiveUserIdentity: async () => ({ appId: 'a1', openId: 'ou1' }),
    };
    const r = await pushAlertNotification(
      { _id: 'u1', plan: 'enterprise', alertPushMode: 'both' },
      { metric: 'price_drop', severity: 'medium', name: '测试' },
      { minPrice: 100 },
      { hotelId: 'h1', hotelName: '测试店' },
      { minPrice: 120 },
      deps,
    );
    assert.equal(calls.groupWebhook, 1, '通道启用时群 webhook 照发');
  });

  it('deps 未注入 isChannelEnabled → 视为启用（降级兼容，不因缺依赖误停通道）', async () => {
    const { pushAlertNotification } = await import('../src/services/alertService.mjs');
    const calls = { groupWebhook: 0 };
    const deps = {
      findActiveBindingByHotel: async () => ({
        _id: 'b1', status: 'active', webhookKey: 'k1', chatid: 'c1', alertMode: 'both',
      }),
      findActiveIdentities: async () => [{ appId: 'a1', openId: 'ou1' }],
      getPlanDefinition: async () => ({ wecomGroupNotifyEnabled: true }),
      sendWecomBotText: async () => { calls.groupWebhook += 1; return { success: true }; },
      sendAibotUserMsg: async () => ({ ok: true }),
      findActiveUserIdentity: async () => ({ appId: 'a1', openId: 'ou1' }),
    };
    await pushAlertNotification(
      { _id: 'u1', plan: 'enterprise', alertPushMode: 'both' },
      { metric: 'price_drop', severity: 'medium', name: '测试' },
      { minPrice: 100 },
      { hotelId: 'h1', hotelName: '测试店' },
      { minPrice: 120 },
      deps,
    );
    assert.equal(calls.groupWebhook, 1, '缺 isChannelEnabled 时保持旧行为');
  });
});

describe('企微通道暂停开关（采集播报链路）', () => {
  it('wecom_webhook 停用 → resolveReportChannel 跳过 webhook 回落', async () => {
    const { resolveReportChannel } = await import('../src/services/scrapeReportService.mjs');
    // 停用：无 chatid（aibot 路），仅 webhook 回落可用 → 通道停用后应返回 null
    const r = await resolveReportChannel(
      { _id: 'u1' },
      'h1',
      {
        findActiveBindingByHotel: async () => ({ _id: 'b1', webhookKey: 'k1' }),
        resolveRawBotId: async () => null,
        isChannelEnabled: async (code) => code !== 'wecom_webhook',
      },
    );
    assert.equal(r, null, '通道停用时 webhook 回落也不走');
  });

  it('wecom_webhook 启用 → webhook 回落正常返回（向后兼容）', async () => {
    const { resolveReportChannel } = await import('../src/services/scrapeReportService.mjs');
    const r = await resolveReportChannel(
      { _id: 'u1' },
      'h1',
      {
        findActiveBindingByHotel: async () => ({ _id: 'b1', webhookKey: 'k1' }),
        resolveRawBotId: async () => null,
        isChannelEnabled: async () => true,
      },
    );
    assert.ok(r, '通道启用时返回 webhook 通道');
    assert.equal(r.kind, 'binding');
  });
});
