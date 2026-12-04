// backend/test/feishuBotMenu.test.mjs
// 飞书机器人自定义菜单（2026-10-28；2026-10-29 修订为合成消息事件架构）：
// 菜单项类型「推送事件」+ event_key 填指令文本 → 服务端合成 im.message.receive_v1
// 形态的单聊文本消息 → 完整复用 handleFeishuMessageEvent（飞书身份适配+路由+回执推送）。
// 第一版直接调 handleSingleChat 绕过飞书适配层，登录指令走到「请绑定账号」分支——真机实测教训。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { handleFeishuBotMenuEvent } from '../src/feishu/menuHandler.mjs';

const wsSrc = readFileSync(new URL('../src/feishu/wsManager.mjs', import.meta.url), 'utf8');

// webhook 包装态（文档示例格式）
const mkEvent = (eventKey, openId = 'ou_menu_user') => ({
  schema: '2.0',
  header: { event_id: 'evt-1', event_type: 'application.bot.menu_v6', app_id: 'cli_test', tenant_key: 'tk' },
  event: {
    operator: { operator_id: { open_id: openId, union_id: 'on_x' } },
    event_key: eventKey,
    timestamp: 1669364458,
  },
});

// SDK 长连接解包态（2026-10-29 真机实测形态）：operator/event_key 在顶层
const mkSdkEvent = (eventKey, openId = 'ou_menu_user') => ({
  operator: { operator_id: { open_id: openId, union_id: 'on_x' } },
  event_key: eventKey,
  timestamp: 1669364458,
});

describe('handleFeishuBotMenuEvent：菜单点击 → 合成消息事件复用消息链路', () => {
  it('event_key 合成为 p2p 文本消息事件，交给消息链路处理器', async () => {
    const seen = [];
    const out = await handleFeishuBotMenuEvent('cli_test', mkEvent('概览'), {
      handleFeishuMessageEvent: async (appId, eventData, opts) => {
        seen.push({ appId, eventData, opts });
        return { handled: true, reply: '今日概览…' };
      },
      deps: { marker: 'biz' },
    });

    assert.equal(out.ok, true);
    assert.equal(out.replied, true);

    const { appId, eventData, opts } = seen[0];
    assert.equal(appId, 'cli_test');
    // 合成事件形态与 im.message.receive_v1 一致（消息链路过滤器全通过）
    assert.equal(eventData.sender.sender_type, 'user');
    assert.equal(eventData.sender.sender_id.open_id, 'ou_menu_user');
    assert.equal(eventData.message.chat_type, 'p2p');
    assert.equal(eventData.message.message_type, 'text');
    assert.deepEqual(JSON.parse(eventData.message.content), { text: '概览' }, 'event_key 即用户说的话');
    assert.match(eventData.message.message_id, /^menu_\d+_/);
    // deps 透传给消息链路（身份适配在链路内完成——第一版就是漏了这层）
    assert.equal(opts.deps.marker, 'biz');
  });

  it('SDK 解包形态（真机实际到达的样子）同样可用', async () => {
    const seen = [];
    const out = await handleFeishuBotMenuEvent('cli_test', mkSdkEvent('登录'), {
      handleFeishuMessageEvent: async (_aid, eventData) => {
        seen.push(eventData);
        return { handled: true, reply: '免密链接…' };
      },
    });
    assert.equal(out.replied, true);
    assert.equal(JSON.parse(seen[0].message.content).text, '登录');
    assert.equal(seen[0].sender.sender_id.open_id, 'ou_menu_user');
  });

  it('缺 open_id 或 event_key → 跳过，不调用消息链路', async () => {
    let called = false;
    const opts = { handleFeishuMessageEvent: async () => { called = true; return { handled: true }; } };

    // 无 open_id：解包态但无 operator（构造真缺字段的事件，不能依赖默认参数）
    const noOpenId = { ...mkSdkEvent('概览') };
    delete noOpenId.operator;
    const r1 = await handleFeishuBotMenuEvent('cli_test', noOpenId, opts);
    assert.equal(r1.ok, false);
    assert.equal(r1.skipped, 'missing_open_id');

    const r2 = await handleFeishuBotMenuEvent('cli_test', mkEvent(''), opts);
    assert.equal(r2.ok, false);
    assert.equal(r2.skipped, 'missing_event_key');

    assert.equal(called, false, '字段不全不得触发业务逻辑');
  });

  it('消息链路返回未处理（handled:false）→ replied:false 不误报', async () => {
    const r = await handleFeishuBotMenuEvent('cli_test', mkEvent('帮助'), {
      handleFeishuMessageEvent: async () => ({ handled: false, reason: 'not_p2p' }),
    });
    assert.equal(r.replied, false);
  });

  it('消息链路抛错被捕获，不向长连接冒泡', async () => {
    const r = await handleFeishuBotMenuEvent('cli_test', mkEvent('概览'), {
      handleFeishuMessageEvent: async () => { throw new Error('boom'); },
    });
    assert.equal(r.ok, false);
    assert.match(String(r.error || ''), /boom/);
  });
});

describe('接入契约：wsManager 订阅菜单事件', () => {
  it('注册 application.bot.menu_v6 并注入业务 deps', () => {
    assert.match(wsSrc, /'application\.bot\.menu_v6'/, '须订阅机器人自定义菜单事件');
    assert.match(wsSrc, /handleFeishuBotMenuEvent/, '须调用菜单处理器');
    const block = wsSrc.slice(wsSrc.indexOf("'application.bot.menu_v6'"), wsSrc.indexOf("'application.bot.menu_v6'") + 900);
    assert.match(block, /getFeishuBusinessDeps/, '须注入业务依赖');
    assert.match(block, /catch/, '须有独立 try/catch，避免单个事件打挂连接');
  });
});
