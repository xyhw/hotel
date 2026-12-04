// 优化 3：飞书卡片按钮（2026-11-04 用户确认下一步）
//
// 需求：帮助回执等高频场景带快捷指令按钮，点按钮=发指令，降低打字成本。
// 方案：
//   ① buildFeishuCardContent 支持 actions 按钮（schema 2.0 card button，value=指令文本）
//   ② sendFeishuUserMarkdown 支持 buttons 参数透传
//   ③ wsManager 订阅 card.action.trigger → handleFeishuCardActionEvent
//      （解析 value.command 合成单聊消息，复用菜单事件的合成形态与既有链路）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildFeishuCardContent } from '../src/feishu/outbound.mjs';
import { handleFeishuCardActionEvent } from '../src/feishu/cardActionHandler.mjs';

describe('buildFeishuCardContent 按钮扩展', () => {
  it('无 buttons 时保持既有结构（零回归）', () => {
    const card = buildFeishuCardContent({ content: '**标题**\n正文' });
    assert.equal(card.schema, '2.0');
    assert.ok(Array.isArray(card.body.elements));
    assert.equal(card.body.elements[0].tag, 'markdown');
    assert.equal(card.body.actions, undefined, '无按钮时不产生 actions');
  });

  it('buttons 追加 action 元素（tag=action，button value 带指令文本）', () => {
    const card = buildFeishuCardContent({
      content: '**菜单**\n正文',
      buttons: [
        { text: '💰 今日房价', command: '价格' },
        { text: '🤖 AI 建议', command: '建议' },
      ],
    });
    assert.ok(Array.isArray(card.body.actions), 'body.actions 存在');
    const action = card.body.actions[0];
    assert.equal(action.tag, 'action');
    assert.equal(action.actions.length, 2);
    assert.equal(action.actions[0].tag, 'button');
    assert.equal(action.actions[0].text.tag, 'plain_text');
    assert.equal(action.actions[0].text.content, '💰 今日房价');
    assert.deepEqual(action.actions[0].value, { command: '价格' }, 'value 携带指令文本');
    assert.equal(action.actions[1].value.command, '建议');
  });

  it('buttons 空数组等价无按钮', () => {
    const card = buildFeishuCardContent({ content: 'x', buttons: [] });
    assert.equal(card.body.actions, undefined);
  });
});

// ---- card.action.trigger 事件处理 ----

describe('handleFeishuCardActionEvent', () => {
  // 飞书 v2 事件形态：event.operator.operator_id.open_id + event.action.value.command
  const EVT = (command, openId = 'ou_test123') => ({
    event: {
      operator: { operator_id: { open_id: openId } },
      operator_tenant_key: 't1',
      action: { value: { command }, tag: 'button' },
      host: 'mobile',
    },
  });

  it('解析按钮 command → 合成单聊消息复用消息链路', async () => {
    const handled = [];
    const r = await handleFeishuCardActionEvent('cli_app1', EVT('价格'), {
      handleFeishuMessageEvent: async (appId, event) => {
        handled.push({ appId, event });
        return { handled: true, reply: 'ok' };
      },
    });
    assert.equal(r.ok, true);
    assert.equal(handled.length, 1, '复用消息处理链路一次');
    assert.equal(handled[0].appId, 'cli_app1');
    const msg = handled[0].event;
    // 合成形态与菜单事件一致：p2p + text + sender user
    assert.equal(msg.message.chat_type, 'p2p');
    assert.equal(msg.message.message_type, 'text');
    assert.equal(JSON.parse(msg.message.content).text, '价格');
    assert.equal(msg.sender.sender_id.open_id, 'ou_test123');
    assert.equal(msg.sender.sender_type, 'user');
  });

  it('缺 open_id / 缺 command 安全跳过', async () => {
    const r1 = await handleFeishuCardActionEvent('cli_app1', { event: { operator: {}, action: { value: { command: '价格' } } } });
    assert.equal(r1.ok, false);
    const r2 = await handleFeishuCardActionEvent('cli_app1', EVT(''));
    assert.equal(r2.ok, false);
  });

  it('链路异常不抛出（返回 ok:false）', async () => {
    const r = await handleFeishuCardActionEvent('cli_app1', EVT('价格'), {
      handleFeishuMessageEvent: async () => { throw new Error('boom'); },
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /boom/);
  });
});
