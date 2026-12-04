import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { handleFeishuMessageEvent } from '../src/feishu/eventRouter.mjs';

describe('feishu/eventRouter 飞书入站事件路由适配', () => {
  it('过滤非 user 发送者与非 p2p 单聊帧', async () => {
    // 机器人消息被忽略
    const r1 = await handleFeishuMessageEvent('cli_test', {
      sender: { sender_type: 'bot' },
      message: { chat_type: 'p2p' },
    });
    assert.equal(r1.handled, false);
    assert.equal(r1.reason, 'not_user');

    // 群聊帧被忽略(P0 仅单聊)
    const r2 = await handleFeishuMessageEvent('cli_test', {
      sender: { sender_type: 'user' },
      message: { chat_type: 'group' },
    });
    assert.equal(r2.handled, false);
    assert.equal(r2.reason, 'not_p2p');
  });

  it('非文本消息返回友好引导提示', async () => {
    let sentReply = null;
    const r = await handleFeishuMessageEvent(
      'cli_test',
      {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_123' } },
        message: { chat_type: 'p2p', message_type: 'image' },
      },
      {
        sendReply: async (text) => {
          sentReply = text;
        },
      },
    );
    assert.equal(r.handled, true);
    // 2026-11-03：文案更新为「文字指令 + 位置」（位置消息已接入附近门店）
    assert.match(sentReply, /文字指令|位置/);
  });

  it('位置消息 → 转成「附近 lat,lng」意图并委托 commandRouter 走附近门店', async () => {
    let capturedReply = null;
    const r = await handleFeishuMessageEvent(
      'cli_test',
      {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_loc' } },
        message: {
          chat_type: 'p2p',
          message_type: 'location',
          content: JSON.stringify({ latitude: '34.759924', longitude: '113.890549', name: '郑州绿博大道' }),
        },
      },
      {
        deps: {
          findIdentity: async () => ({ status: 'active', userId: 'u1' }),
          searchNearbyHotels: async (lat, lng) => {
            assert.equal(lat, 34.759924);
            assert.equal(lng, 113.890549);
            return {
              ok: true,
              city: '郑州',
              rows: [{ hotelId: 'hz-1', providerId: 'huazhu', name: '全季郑州绿博大道店', distance: 300 }],
            };
          },
        },
        sendReply: async (text) => { capturedReply = text; },
      },
    );
    assert.equal(r.handled, true);
    assert.match(capturedReply, /附近门店/);
    assert.match(capturedReply, /全季郑州绿博大道店/);
  });

  it('未配对用户发送口令：触发 activateIdentity 激活并返回配对成功提示', async () => {
    let activated = null;
    let sentReply = null;

    const mockDeps = {
      // 未配对：findIdentity 返回 null
      findIdentity: async () => null,
      // 模拟找到 pending 记录
      findPendingIdentityByCode: async (_botId, hash) => {
        return {
          _id: 'ident_id_1',
          identityCodeHash: hash,
          identityCodeExpireAt: new Date(Date.now() + 600000), // 未过期
        };
      },
      activateIdentity: async (id, openId) => {
        activated = { id, openId };
        return { _id: id, status: 'active' };
      },
    };

    const r = await handleFeishuMessageEvent(
      'cli_app_1',
      {
        sender: {
          sender_type: 'user',
          sender_id: { open_id: 'ou_new_user', union_id: 'on_new_user' },
          tenant_key: 't_key_xyz',
        },
        message: {
          chat_type: 'p2p',
          message_type: 'text',
          content: JSON.stringify({ text: 'HR-123456' }),
        },
      },
      {
        deps: mockDeps,
        sendReply: async (text) => {
          sentReply = text;
        },
      },
    );

    assert.equal(r.handled, true);
    assert.ok(activated);
    assert.equal(activated.id, 'ident_id_1');
    assert.equal(activated.openId, 'ou_new_user');
    assert.match(sentReply, /配对成功/);
  });

  it('已配对用户发送「全部门店」：触发 listAllHotelsOverview 并回执列表', async () => {
    let sentReply = null;

    const mockDeps = {
      findIdentity: async () => ({
        _id: 'ident_active_1',
        userId: 'user_owner_1',
        status: 'active',
      }),
      listAllHotelsOverview: async (_userId) => [
        { hotelId: 'h1', hotelName: '洛阳如家', minPrice: 288, alertCount: 0 },
        { hotelId: 'h2', hotelName: '西安希尔顿', minPrice: 699, alertCount: 2, soldOutRate: 85 },
      ],
    };

    const r = await handleFeishuMessageEvent(
      'cli_app_1',
      {
        sender: {
          sender_type: 'user',
          sender_id: { open_id: 'ou_vip' },
        },
        message: {
          chat_type: 'p2p',
          message_type: 'text',
          content: JSON.stringify({ text: '全部门店' }),
        },
      },
      {
        deps: mockDeps,
        sendReply: async (text) => {
          sentReply = text;
        },
      },
    );

    assert.equal(r.handled, true);
    assert.match(sentReply, /我的门店概览/);
    assert.match(sentReply, /洛阳如家/);
    assert.match(sentReply, /西安希尔顿/);
    assert.match(sentReply, /699/);
  });

  it('已配对用户发送「帮助」：返回单聊专用人话版帮助', async () => {
    let sentReply = null;
    const mockDeps = {
      findIdentity: async () => ({
        _id: 'ident_active_2',
        userId: 'user_owner_2',
        status: 'active',
      }),
    };

    const r = await handleFeishuMessageEvent(
      'cli_app_1',
      {
        sender: {
          sender_type: 'user',
          sender_id: { open_id: 'ou_vip2' },
        },
        message: {
          chat_type: 'p2p',
          message_type: 'text',
          content: JSON.stringify({ text: '帮助' }),
        },
      },
      {
        deps: mockDeps,
        sendReply: async (text) => {
          sentReply = text;
        },
      },
    );

    assert.equal(r.handled, true);
    assert.match(sentReply, /全部门店/);
    assert.match(sentReply, /价格/);
    assert.match(sentReply, /告警/);
  });
});

// ---- 会话访问事件：机器人主动先发欢迎（p2p_chat_create / bot_p2p_chat_entered）----
import {
  handleFeishuChatAccessEvent,
  __resetChatWelcomeForTest,
} from '../src/feishu/eventRouter.mjs';

describe('feishu/eventRouter 会话访问事件主动欢迎', () => {
  it('新用户打开对话框 → 机器人主动发送欢迎引导（用户先不用说话）', async () => {
    __resetChatWelcomeForTest();
    let sentContent = null;
    let sendCount = 0;
    const r = await handleFeishuChatAccessEvent(
      'cli_test',
      { operator_id: { open_id: 'ou_new_001', union_id: 'on_new_001' }, chat_id: 'oc_x1' },
      {
        deps: { findIdentity: async () => null },
        sendReply: async (content) => {
          sendCount += 1;
          sentContent = content;
          return { ok: true };
        },
      },
    );
    assert.equal(r.handled, true);
    assert.equal(sendCount, 1);
    assert.match(sentContent, /欢迎使用 HotelRadar/);
    assert.match(sentContent, /第 1 步 · 选择您的酒店集团/);
    assert.match(sentContent, /HR-XXXXXX/);
  });

  it('同一用户重复进入会话 → 幂等不重复打扰', async () => {
    __resetChatWelcomeForTest();
    let sendCount = 0;
    const opts = {
      deps: { findIdentity: async () => null },
      sendReply: async () => {
        sendCount += 1;
        return { ok: true };
      },
    };
    const ev = { operator_id: { open_id: 'ou_dup_002' } };
    await handleFeishuChatAccessEvent('cli_test', ev, opts);
    const r2 = await handleFeishuChatAccessEvent('cli_test', ev, opts);
    assert.equal(r2.handled, false);
    assert.equal(r2.reason, 'already_welcomed');
    assert.equal(sendCount, 1);
  });

  it('已有激活身份的老用户 → 不推欢迎（避免打扰）', async () => {
    __resetChatWelcomeForTest();
    let sendCount = 0;
    const r = await handleFeishuChatAccessEvent(
      'cli_test',
      { operator_id: { open_id: 'ou_old_003' } },
      {
        deps: { findIdentity: async () => ({ _id: 'ident_x', status: 'active' }) },
        sendReply: async () => {
          sendCount += 1;
          return { ok: true };
        },
      },
    );
    assert.equal(r.handled, false);
    assert.equal(r.reason, 'identity_exists');
    assert.equal(sendCount, 0);
  });

  it('v2 事件包装形态（event.operator_id）与缺 open_id 兜底均兼容', async () => {
    __resetChatWelcomeForTest();
    let sendCount = 0;
    const opts = {
      deps: { findIdentity: async () => null },
      sendReply: async () => {
        sendCount += 1;
        return { ok: true };
      },
    };
    // v2 包装：data.event.operator_id.open_id
    const r1 = await handleFeishuChatAccessEvent(
      'cli_test',
      { event: { operator_id: { open_id: 'ou_v2_004' }, chat_id: 'oc_x2' } },
      opts,
    );
    assert.equal(r1.handled, true);
    // 缺 open_id → 不处理不发送
    const r2 = await handleFeishuChatAccessEvent('cli_test', { operator_id: {} }, opts);
    assert.equal(r2.handled, false);
    assert.equal(r2.reason, 'no_open_id');
    assert.equal(sendCount, 1);
  });
});
