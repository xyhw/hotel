// backend/test/magicAuthService.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isFeishuClient,
  createFeishuMagicToken,
  verifyFeishuMagicToken,
} from '../src/services/magicAuthService.mjs';

describe('magicAuthService 飞书专属免密与环境校验', () => {
  it('isFeishuClient 正确识别飞书客户端 User-Agent', () => {
    // 典型移动端与桌面端飞书 / Lark UA
    const larkIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Lark/6.10.3';
    const feishuAndroid = 'Mozilla/5.0 (Linux; Android 13; Build/TP1A.220624.014) Mobile Safari/537.36 Feishu/6.8.5';
    const feishuMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/116.0.0.0 Safari/537.36 Feishu/7.12.0';

    assert.equal(isFeishuClient(larkIos), true, 'Lark iOS 应判定为飞书');
    assert.equal(isFeishuClient(feishuAndroid), true, 'Feishu Android 应判定为飞书');
    assert.equal(isFeishuClient(feishuMac), true, 'Feishu Mac 应判定为飞书');

    // 常见外部浏览器，必须全部拒绝
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    const safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15';
    const wechat = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) Mobile/15E148 MicroMessenger/8.0.38';

    assert.equal(isFeishuClient(chrome), false, '普通 Chrome 必须拦截');
    assert.equal(isFeishuClient(safari), false, '普通 Safari 必须拦截');
    assert.equal(isFeishuClient(wechat), false, '微信浏览器必须拦截');
    assert.equal(isFeishuClient(''), false, '空 UA 必须拦截');
    assert.equal(isFeishuClient(null), false, 'null UA 必须拦截');
  });

  it('createFeishuMagicToken 生成格式合规的专属签名凭证', () => {
    const userId = '6ad893dfb803acfc2dcb2e7a';
    const openId = 'ou_fc38be1e0444c88220ac4c9c6649bbac';
    const token = createFeishuMagicToken({ userId, openId });

    assert.ok(typeof token === 'string' && token.length > 20);
    const parts = token.split('.');
    assert.equal(parts.length, 4, '应由 4 部分拼接 (userId.openId.expireAt.sig)');
    assert.equal(parts[0], userId);
    assert.equal(parts[1], openId);
    assert.ok(Number(parts[2]) > Date.now());
  });

  it('verifyFeishuMagicToken 校验有效凭证并支持在有效期内多次复验（无感换票）', () => {
    const userId = '6ad893dfb803acfc2dcb2e7a';
    const openId = 'ou_fc38be1e0444c88220ac4c9c6649bbac';
    const token = createFeishuMagicToken({ userId, openId, expiresInMs: 3600 * 1000 });

    // 第一次验证
    const v1 = verifyFeishuMagicToken(token);
    assert.equal(v1.ok, true);
    assert.equal(v1.userId, userId);
    assert.equal(v1.openId, openId);

    // 第二次复验（模拟用户从历史聊天重复打开），必须依旧通过
    const v2 = verifyFeishuMagicToken(token);
    assert.equal(v2.ok, true);
    assert.equal(v2.userId, userId);
  });

  it('verifyFeishuMagicToken 防篡改与防伪造：任何篡改均直接拒绝', () => {
    const userId = '6ad893dfb803acfc2dcb2e7a';
    const openId = 'ou_fc38be1e0444c88220ac4c9c6649bbac';
    const token = createFeishuMagicToken({ userId, openId });

    const parts = token.split('.');
    // 尝试篡改用户 ID
    const tamperedUser = `fakeUser.${parts[1]}.${parts[2]}.${parts[3]}`;
    assert.equal(verifyFeishuMagicToken(tamperedUser).ok, false);

    // 尝试篡改 openId
    const tamperedOpenId = `${parts[0]}.fakeOpenId.${parts[2]}.${parts[3]}`;
    assert.equal(verifyFeishuMagicToken(tamperedOpenId).ok, false);

    // 尝试篡改签名
    const tamperedSig = `${parts[0]}.${parts[1]}.${parts[2]}.badSignature`;
    assert.equal(verifyFeishuMagicToken(tamperedSig).ok, false);
  });

  it('verifyFeishuMagicToken 超期自动失效', () => {
    const userId = '6ad893dfb803acfc2dcb2e7a';
    const openId = 'ou_fc38be1e0444c88220ac4c9c6649bbac';
    // 签发一个已经过去的负超时凭证
    const expiredToken = createFeishuMagicToken({ userId, openId, expiresInMs: -1000 });
    const res = verifyFeishuMagicToken(expiredToken);
    assert.equal(res.ok, false);
    assert.match(res.error, /已过期/);
  });
});
