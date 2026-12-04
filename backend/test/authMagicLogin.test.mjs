// 飞书免密登录 H5（2026-10-26 用户拍板「下一步要在飞书对话里发 h5 链接免密登录」）：
// 单聊发「登录」→ 生成一次性 magic token（哈希存库/10 分钟/用后即焚）→
// 回复 H5 链接（/auth/callback?token=xxx）→ H5 用 magic token 换正常 JWT 落地。
// 安全：链接不含 JWT——泄露最多被消费一次，过期即失效。
// 同时验证用户名同步「飞书名+openId尾6位」（同 id 唯一，重名根治）。
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { handleSingleChat } from '../src/aibot/commandRouter.mjs';
import { __resetSingleSessionForTest } from '../src/aibot/commandRouter.mjs';

const authSource = readFileSync(new URL('../src/routes/auth.mjs', import.meta.url), 'utf8');
const daemonSource = readFileSync(new URL('../src/aibot/daemon.mjs', import.meta.url), 'utf8');
const userSource = readFileSync(new URL('../src/models/User.mjs', import.meta.url), 'utf8');
const callbackSource = readFileSync(new URL('../../frontend-h5/src/pages/AuthCallback.vue', import.meta.url), 'utf8');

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
  findIdentity: async () => ({ status: 'active', userId: 'u-old' }),
  findPendingIdentityByCode: async () => null,
  createMagicLoginToken: async () => ({ ok: true, url: 'https://hotelclaw.zhuojing.cc/auth/callback?token=abc123', expiresInMin: 10 }),
  listUserHotels: async () => [],
  now: () => new Date(),
  ...over,
});

beforeEach(() => __resetSingleSessionForTest());

describe('飞书免密登录链接', () => {
  it('已配对用户发「登录」→ 回执含 H5 链接与有效期说明', async () => {
    const deps = mkDeps();
    const out = await handleSingleChat(FRAME_SINGLE('登录'), deps);
    assert.match(out.content, /hotelclaw\.zhuojing\.cc\/auth\/callback\?token=/, '回执须含免密链接');
    assert.match(out.content, /小时|分钟|仅限|反复点击/, '须说明有效期与重复点击支持');
  });

  it('链接为 markdown 超链格式（飞书卡片可点击）', async () => {
    const deps = mkDeps();
    const out = await handleSingleChat(FRAME_SINGLE('网页版'), deps);
    assert.match(out.content, /\[[^\]]+\]\(https?:\/\//, '飞书 markdown 超链 [text](url)');
  });

  it('「H5」「打开网页」等同义触发', async () => {
    for (const text of ['H5', '打开网页']) {
      __resetSingleSessionForTest();
      const deps = mkDeps();
      const out = await handleSingleChat(FRAME_SINGLE(text), deps);
      assert.match(out.content, /auth\/callback\?token=/, `「${text}」应触发免密链接`);
    }
  });

  it('createMagicLoginToken 失败 → 降级提示而非崩溃', async () => {
    const deps = mkDeps({ createMagicLoginToken: async () => ({ ok: false, error: 'boom' }) });
    const out = await handleSingleChat(FRAME_SINGLE('登录'), deps);
    assert.match(out.content, /稍后再试|失败|稍后/, '失败须给降级提示');
    assert.doesNotMatch(out.content, /auth\/callback\?token=/);
  });

  it('未配对用户发「登录」→ 引导配对而非发链接', async () => {
    const deps = mkDeps({
      findIdentity: async () => null,
      registerUserByBot: async () => ({ ok: true, existing: false, matchedByPhone: false, user: { _id: 'u-new', username: '明明_x' }, identity: { status: 'active', userId: 'u-new' } }),
      getFeishuUserProfile: async () => ({ ok: false, error: 'no_profile' }),
    });
    const out = await handleSingleChat(FRAME_SINGLE('登录'), deps);
    assert.match(out.content, /专属账号已创建|华住|锦江/, '未配对走建号/引导流程，不发链接');
    assert.doesNotMatch(out.content, /auth\/callback\?token=/);
  });

  it('backend 源码契约：magic-login 端点 + 飞书环境阻断 + HMAC可复用与用后即焚兼容', () => {
    assert.ok(authSource.includes("'/magic-login'"), '须有 POST /api/auth/magic-login 端点');
    assert.ok(/isFeishuClient/.test(authSource), '须进行飞书环境校验阻断外部浏览器');
    assert.ok(/verifyFeishuMagicToken/.test(authSource), '须支持可复用 HMAC 免密签名验证');
    assert.ok(/signToken/.test(authSource), '兑换成功须签发正常 JWT');
  });

  it('H5 回调页：magic token 须换 JWT 落地（不得把 query token 当 JWT 直接存）', () => {
    assert.ok(callbackSource.includes('exchangeMagicLogin'), '回调页须经 magic-login 接口换 JWT');
    assert.ok(!/saveAuthToken\(token\)/.test(callbackSource), '不得直接存 query token（那是 magic token 不是 JWT）');
  });

  it('H5 回调页：redirect 须过站内白名单（防 open redirect）', () => {
    assert.ok(/function safeRedirect\(/.test(callbackSource), '须有 safeRedirect 白名单函数');
    assert.ok(/startsWith\('\/\/'\)/.test(callbackSource), '须拒绝协议相对 URL（//evil.com）');
    assert.ok(/safeRedirect\(route\.query\.redirect\)/.test(callbackSource), 'redirect 必须经 safeRedirect 处理');
    assert.ok(!/const redirect = \(route\.query\.redirect as string\) \|\|/.test(callbackSource), '不得直接使用原始 redirect');
  });

  it('daemon 源码契约：createMagicLoginToken dep（专属HMAC凭证+buildMagicLoginUrl）', () => {
    assert.ok(daemonSource.includes('createMagicLoginToken'), 'daemon 须实现 createMagicLoginToken dep');
    assert.ok(/createFeishuMagicToken/.test(daemonSource), '须使用专属签名凭证');
    assert.ok(daemonSource.includes('buildMagicLoginUrl'), '须构建 H5 免密链接');
  });
});

describe('用户名同步：飞书名 + openId 尾巴（同 id 唯一）', () => {
  const mkRegDeps = () => ({
    findIdentity: async () => null,
    findPendingIdentityByCode: async () => null,
    getFeishuUserProfile: async () => ({ ok: true, name: '明明', mobile: '+8613510300720' }),
    registerUserByBot: async (args) => ({
      ok: true, existing: false, matchedByPhone: false,
      user: { _id: 'u-new', username: args.displayName ? `${args.displayName}_${String(args.openId || '').replace(/^ou_/, '').slice(-6)}` : 'fs_x' },
      identity: { status: 'active', userId: 'u-new' },
    }),
    listUserHotels: async () => [],
  });

  it('建号回执照旧（飞书名路径不被破坏）', async () => {
    const deps = { ...mkRegDeps(), now: () => new Date() };
    const out = await handleSingleChat(FRAME_SINGLE('你好'), deps);
    assert.match(out.content, /专属账号已创建/);
  });

  it('daemon 源码契约：displayName 派生须拼接 openId 尾巴（名字+id，重名根治）', () => {
    // finalUsername = displayName + '_' + openId 尾部（而非裸 displayName）
    assert.ok(
      /\$\{displayName\}_\$\{?[A-Za-z]*[Ii]d/.test(daemonSource) || /displayName[\s\S]{0,300}openId[\s\S]{0,200}slice\(-6\)/.test(daemonSource),
      'username 须为 飞书名_openId尾6位',
    );
  });
});
