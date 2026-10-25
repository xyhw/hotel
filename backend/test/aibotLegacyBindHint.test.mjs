// 需求 1（2026-10-25 用户拍板）：已有 App 账号的老用户私聊机器人 → 静默建空号
// → 回「你还没有监控中的门店」→ 用户懵（H5 里明明有店）。
// 修复：零门槛建号回执追加「系统账号绑定」引导——已有 App 账号的用户
// 生成口令发机器人即可把聊天身份关联到已有账号（数据无损）。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { handleSingleChat, parseIntent } from '../src/aibot/commandRouter.mjs';
import { __resetSingleSessionForTest } from '../src/aibot/commandRouter.mjs';

const FRAME_SINGLE = (content, fromUserid = 'fs-new-1') => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: {
      msgid: 'm1',
      chattype: 'single',
      from: { userid: fromUserid },
      msgtype: 'text',
      text: { content },
    },
    headers: { req_id: 'req-1' },
  },
});

const mkDeps = (over = {}) => ({
  findIdentity: async () => null, // 未配对
  findPendingIdentityByCode: async () => null,
  registerUserByBot: async () => ({
    ok: true,
    existing: false,
    user: { _id: 'u-new', username: 'fs_x' },
    identity: { status: 'active', userId: 'u-new' },
  }),
  listUserHotels: async () => [],
  now: () => new Date(),
  ...over,
});

beforeEach(() => __resetSingleSessionForTest());

describe('老用户系统账号绑定引导（需求 1）', () => {
  it('寒暄触发建号 → 回执须含「已有 App 账号」口令绑定引导', async () => {
    const deps = mkDeps();
    const out = await handleSingleChat(FRAME_SINGLE('你好'), deps);
    // 建号确认 + 集团选择漏斗照旧（新用户主流程不破坏）
    assert.match(out.content, /专属账号已创建|已创建/);
    assert.match(out.content, /华住|锦江/);
    // 新增：App 账号关联引导
    assert.match(out.content, /已有 App 账号|App 账号/);
    assert.match(out.content, /口令/);
    assert.match(out.content, /我的 →/);
  });

  it('首条消息是集团选择（如「华住」）→ 建号+城市引导照旧，同样附绑定引导', async () => {
    const deps = mkDeps();
    const out = await handleSingleChat(FRAME_SINGLE('华住'), deps);
    assert.match(out.content, /已选平台：华住/);
    assert.match(out.content, /口令/);
  });

  it('口令配对成功 → 不出现建号与绑定引导（已有身份不走建号分支）', async () => {
    const deps = mkDeps({
      findPendingIdentityByCode: async () => ({ _id: 'p1', status: 'pending', userId: 'u-old', expireAt: new Date(Date.now() + 3600_000), bindingCodeHash: 'x' }),
    });
    // 注：口令形态走 findPendingIdentityByCode 命中即配对成功（isBindingCodeValid 由实现校验）
    const out = await handleSingleChat(FRAME_SINGLE('HR-ABC123'), deps);
    assert.doesNotMatch(out.content || '', /已创建/);
  });
});
