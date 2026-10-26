// 飞书身份同步与手机号自动匹配（2026-10-26 用户拍板两连）：
// ① 未配对用户私聊 → openId 查飞书手机号 → 命中已有 App 账号（User.phone）→ 直接关联（免口令）；
//    未命中 → 建号时 phone 写入。
// ② 系统用户名与飞书身份字段同步（「这样不会乱」）：
//    内部用户 → contact API name；外部组织用户（contact 41050）→ p2p 会话信息 name
//    （GET /im/v1/chats/:chat_id 的 name 即对方名字，本应用已具 im:chat:readonly 权限）。
//    建号 username/nickname/label 全部同步飞书名；两者都拿不到 → fs_<openId> 兑底。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { handleSingleChat } from '../src/aibot/commandRouter.mjs';
import { __resetSingleSessionForTest } from '../src/aibot/commandRouter.mjs';

const daemonSource = readFileSync(new URL('../src/aibot/daemon.mjs', import.meta.url), 'utf8');

const FRAME_SINGLE = (content, fromUserid = 'fs-user-9') => ({
  botId: 'bot-1',
  platform: 'feishu',
  feishuChatId: 'oc_chat_test_1',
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
  getFeishuUserProfile: async () => ({ ok: true, name: '明明', mobile: '+8613510300720' }),
  registerUserByBot: async ({ phone, displayName }) => {
    // 默认桩：手机号命中已有账号（matchedByPhone）
    if (phone === '13510300720') {
      return {
        ok: true, existing: true, matchedByPhone: true,
        user: { _id: 'u-old', username: 'bttme', phone: '13510300720' },
        identity: { status: 'active', userId: 'u-old' },
      };
    }
    return {
      ok: true, existing: false, matchedByPhone: false,
      user: { _id: 'u-new', username: displayName || `fs_${phone}` },
      identity: { status: 'active', userId: 'u-new' },
    };
  },
  listUserHotels: async () => [],
  now: () => new Date(),
  ...over,
});

beforeEach(() => __resetSingleSessionForTest());

describe('飞书手机号自动匹配', () => {
  it('未配对飞书用户发寒暄 → 查手机号 → 命中已有账号 → 回执「已自动关联」', async () => {
    const deps = mkDeps();
    const out = await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.match(out.content, /已自动关联/, '命中后应告知自动关联: ' + out.content);
    assert.match(out.content, /bttme|App 账号/, '应提及关联的账号');
    assert.doesNotMatch(out.content, /专属账号已创建/, '命中老账号不得再走建号文案');
  });

  it('registerUserByBot 收到的是 +86 剥离后的 11 位手机号', async () => {
    let gotPhone = null;
    const deps = mkDeps({
      registerUserByBot: async (args) => { gotPhone = args?.phone; return mkDeps().registerUserByBot(args); },
    });
    await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.equal(gotPhone, '13510300720', '传给匹配层的 phone 须已剥离 +86');
  });

  it('getFeishuUserProfile 失败（外部用户 41050 且无会话名）→ 走现有建号流程，零打扰', async () => {
    const deps = mkDeps({ getFeishuUserProfile: async () => ({ ok: false, error: 'no_user_authority' }) });
    const out = await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.match(out.content, /专属账号已创建/, '拿不到手机号照旧建号');
    assert.doesNotMatch(out.content, /已自动关联/);
  });

  it('手机号未命中任何账号 → 建号回执照旧 + phone/displayName 由 daemon 层落库', async () => {
    const deps = mkDeps({
      registerUserByBot: async () => ({
        ok: true, existing: false, matchedByPhone: false,
        user: { _id: 'u-new', username: '明明' },
        identity: { status: 'active', userId: 'u-new' },
      }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.match(out.content, /专属账号已创建/, '未命中走建号文案');
  });

  it('口令消息优先走口令配对，不触发手机号查询', async () => {
    let profileQueried = 0;
    const deps = mkDeps({
      getFeishuUserProfile: async () => { profileQueried += 1; return { ok: true, name: '明明', mobile: '+8613510300720' }; },
    });
    await handleSingleChat(FRAME_SINGLE('HR-AB12CD'), deps);
    assert.equal(profileQueried, 0, '口令形态消息不得查询（口令优先）');
  });

  it('企微平台不查询飞书身份', async () => {
    let profileQueried = 0;
    const deps = mkDeps({
      getFeishuUserProfile: async () => { profileQueried += 1; return { ok: true, name: '明明', mobile: '13510300720' }; },
    });
    const frame = FRAME_SINGLE('你好');
    frame.platform = 'wecom';
    await handleSingleChat(frame, deps);
    assert.equal(profileQueried, 0, '企微消息不调飞书 API');
  });

  it('matchedByPhone 关联成功后，下一条消息按已配对处理（identity 已激活）', async () => {
    const deps = mkDeps();
    await handleSingleChat(FRAME_SINGLE('你好'), deps); // 首条：自动关联
    // 重置会话（真实场景中建号漏斗只挂在新号流程；这里只验证身份激活后的指令路由）
    __resetSingleSessionForTest();
    // 第二条：已配对身份 → 正常指令路由（help 指令回帮助）
    const deps2 = mkDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u-old' }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('帮助'), deps2);
    assert.match(out.content, /酒店助手|添加|查询/, '已配对后应走正常指令流');
  });
});

describe('飞书身份字段同步（用户名不乱）', () => {
  it('内部用户 → contact API name 同步为建号 displayName', async () => {
    let got = {};
    const deps = mkDeps({
      registerUserByBot: async (args) => {
        got = args;
        // 该用例专注名字同步：不走手机号匹配分支
        return { ok: true, existing: false, matchedByPhone: false,
          user: { _id: 'u-new', username: args.displayName || 'fs_x' },
          identity: { status: 'active', userId: 'u-new' } };
      },
    });
    const out = await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.equal(got.displayName, '明明', 'displayName 须为飞书名');
    assert.match(out.content, /专属账号已创建/);
  });

  it('外部组织用户 → contact 41050 → p2p 会话名兑底同步（chatId 须透传）', async () => {
    let gotArgs = null;
    const deps = mkDeps({
      getFeishuUserProfile: async (botId, openId, chatId) => {
        // 模拟 daemon 真实链路：contact 失败 → 用 chatId 查会话名
        assert.equal(botId, 'bot-1');
        assert.equal(chatId, 'oc_chat_test_1', 'chatId 须从 frameInfo 透传给身份查询');
        return { ok: true, name: '林外卖(外部)', mobile: '' };
      },
      registerUserByBot: async (args) => { gotArgs = args; return mkDeps().registerUserByBot(args); },
    });
    await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.equal(gotArgs.displayName, '林外卖(外部)', '外部用户名须同步会话名');
    assert.equal(gotArgs.phone, undefined, '外部用户拿不到手机号，phone 不传');
  });

  it('daemon 源码契约：getFeishuUserProfile 双层回落 + displayName 建号 + matchedByPhone', () => {
    assert.ok(daemonSource.includes('getFeishuUserProfile'), 'daemon 须实现 getFeishuUserProfile dep');
    assert.ok(daemonSource.includes('/open-apis/im/v1/chats/'), '须有 p2p 会话信息回落（外部用户名字源）');
    assert.ok(/phone[\s\S]{0,200}User\.findOne\(\{ phone \}\)/.test(daemonSource), '须有按 phone 查已有用户分支');
    assert.ok(daemonSource.includes('matchedByPhone'), '须返回 matchedByPhone 标志');
    assert.ok(daemonSource.includes('displayName'), '建号须接受 displayName（飞书名同步）');
  });
});
