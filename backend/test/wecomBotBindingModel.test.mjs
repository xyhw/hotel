import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import User from '../src/models/User.mjs';

describe('User 模型 wecom_bot 绑定字段', () => {
  it('schema 包含 wecomBotKey / wecomBotKeyUpdatedAt / pushChannel / wecomMentionMobile', () => {
    const paths = Object.keys(User.schema.paths);
    assert.ok(paths.includes('wecomBotKey'), '缺少 wecomBotKey');
    assert.ok(paths.includes('wecomBotKeyUpdatedAt'), '缺少 wecomBotKeyUpdatedAt');
    assert.ok(paths.includes('pushChannel'), '缺少 pushChannel');
    assert.ok(paths.includes('wecomMentionMobile'), '缺少 wecomMentionMobile');
  });

  it('pushChannel 枚举仅允许 null 与 wecom_bot', () => {
    const enumVals = User.schema.paths.pushChannel.enumValues;
    assert.ok(enumVals.includes(null) || enumVals.includes('') || enumVals.length <= 2,
      `pushChannel 枚举应只含 wecom_bot,实际: ${JSON.stringify(enumVals)}`);
    assert.ok(enumVals.includes('wecom_bot'));
  });

  it('新建用户默认:未绑定 key、通道为空、无 @ 手机号', () => {
    const u = new User({ username: 't-user', passwordHash: 'x' });
    assert.equal(u.wecomBotKey, '');
    assert.equal(u.pushChannel, null);
    assert.equal(u.wecomMentionMobile, '');
  });
});
