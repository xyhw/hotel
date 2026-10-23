import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  sendUserDirectMessage,
  sendUserDirectMarkdown,
  sendRichByTarget,
} from '../src/services/userNotificationDispatch.mjs';

describe('userNotificationDispatch 用户私聊通知统一分发器', () => {
  it('企微身份：路由至 sendAibotUserMsg 并标注 channel: wecom', async () => {
    let wecomCall = null;
    let feishuCall = null;

    const mockDeps = {
      findActiveUserIdentity: async () => ({
        platform: 'wecom',
        botId: 'bot_123',
        userid: 'wx_user_1',
      }),
      sendAibotUserMsg: async (target, payload) => {
        wecomCall = { target, payload };
        return { ok: true };
      },
      sendFeishuUserText: async (target, payload) => {
        feishuCall = { target, payload };
        return { ok: true };
      },
    };

    const res = await sendUserDirectMessage('user_mock_1', { content: '企微告警' }, mockDeps);
    assert.equal(res.ok, true);
    assert.equal(res.channel, 'wecom');
    assert.ok(wecomCall);
    assert.equal(wecomCall.target.botId, 'bot_123');
    assert.equal(wecomCall.target.userid, 'wx_user_1');
    assert.equal(wecomCall.payload.content, '企微告警');
    assert.equal(feishuCall, null, '企微身份不得调用飞书接口');
  });

  it('飞书身份：路由至 sendFeishuUserText 并标注 channel: feishu', async () => {
    let wecomCall = null;
    let feishuCall = null;

    const mockDeps = {
      findActiveUserIdentity: async () => ({
        platform: 'feishu',
        appId: 'cli_fs_1',
        openId: 'ou_fs_user',
      }),
      sendAibotUserMsg: async (target, payload) => {
        wecomCall = { target, payload };
        return { ok: true };
      },
      sendFeishuUserText: async (target, payload) => {
        feishuCall = { target, payload };
        return { ok: true };
      },
    };

    const res = await sendUserDirectMessage('user_mock_2', { content: '飞书告警' }, mockDeps);
    assert.equal(res.ok, true);
    assert.equal(res.channel, 'feishu');
    assert.ok(feishuCall);
    assert.equal(feishuCall.target.appId, 'cli_fs_1');
    assert.equal(feishuCall.target.openId, 'ou_fs_user');
    assert.equal(feishuCall.payload.content, '飞书告警');
    assert.equal(wecomCall, null, '飞书身份不得调用企微接口');
  });

  it('Markdown 消息：飞书走 sendFeishuUserMarkdown 卡片，企微走 sendAibotUserMsg', async () => {
    let cardCall = null;
    const mockDeps = {
      findActiveUserIdentity: async () => ({
        platform: 'feishu',
        appId: 'cli_fs_2',
        openId: 'ou_fs_user_2',
      }),
      sendFeishuUserMarkdown: async (target, payload) => {
        cardCall = { target, payload };
        return { ok: true };
      },
    };

    const res = await sendUserDirectMarkdown(
      'user_mock_3',
      { content: '**日报**\n- 数据1', title: 'AI 日报' },
      mockDeps,
    );
    assert.equal(res.ok, true);
    assert.equal(res.channel, 'feishu');
    assert.ok(cardCall);
    assert.equal(cardCall.payload.title, 'AI 日报');
    assert.equal(cardCall.target.openId, 'ou_fs_user_2');
  });

  it('无配对身份时返回错误', async () => {
    const mockDeps = {
      findActiveUserIdentity: async () => null,
    };
    const res = await sendUserDirectMessage('user_none', { content: 'test' }, mockDeps);
    assert.equal(res.ok, false);
    assert.match(res.error, /未配对/);
  });

  it('sendRichByTarget：飞书 target 走卡片（markdown 富文本），企微 target 走 text+aibot 降级方言', async () => {
    let feishuCall = null;
    let wecomCall = null;
    const mockDeps = {
      sendFeishuUserMarkdown: async (target, payload) => {
        feishuCall = { target, payload };
        return { ok: true, messageId: 'om_rich_1' };
      },
      sendAibotUserMsg: async (target, payload) => {
        wecomCall = { target, payload };
        return { ok: true };
      },
    };

    // 同一段富文本内容：飞书应拿到原文（卡片支持 markdown），企微应拿到降级后文本
    const rich = '**📊 采集播报**\n- 房型A ¥300\n---\n💡 建议跟进';

    // 飞书：卡片，原样 markdown
    const rFeishu = await sendRichByTarget(
      { appId: 'cli_fs_rich', openId: 'ou_rich_1' },
      { content: rich, title: '采集播报' },
      mockDeps,
    );
    assert.equal(rFeishu.ok, true);
    assert.equal(rFeishu.channel, 'feishu');
    assert.ok(feishuCall);
    assert.equal(feishuCall.payload.content, rich, '飞书卡片应拿到未降级原文');
    assert.equal(feishuCall.payload.title, '采集播报');

    // 企微：text，出站前过 aibot 降级（去**加粗/---分割线/- 列表）
    const rWecom = await sendRichByTarget(
      { botId: 'bot_rich', userid: 'wx_rich' },
      { content: rich, title: '采集播报' },
      mockDeps,
    );
    assert.equal(rWecom.ok, true);
    assert.equal(rWecom.channel, 'wecom');
    assert.ok(wecomCall);
    assert.ok(!wecomCall.payload.content.includes('**'), '企微 text 腿不应含 ** 裸星号');
    assert.ok(!/^---$/m.test(wecomCall.payload.content), '企微 text 腿 --- 分割线应已改写');
    assert.ok(wecomCall.payload.content.includes('· 房型A ¥300'), '企微列表项应降级为中点');
    assert.ok(wecomCall.payload.content.includes('📊 采集播报'), '降级后语义文字应保留');
  });

  it('sendRichByTarget：无 target 识别信息时返回错误', async () => {
    const r = await sendRichByTarget({}, { content: 'x' }, {});
    assert.equal(r.ok, false);
    assert.match(r.error, /不完整|未识别/);
  });
});
