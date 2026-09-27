import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import AibotBinding from '../src/models/AibotBinding.mjs';
import { generateBindingCode, normalizeBindingCode, hashBindingCode, isBindingCodeValid, isBindingCodeExpired, BINDING_CODE_TTL_MS } from '../src/aibot/bindingCode.mjs';

describe('AibotBinding 模型', () => {
  it('schema 含核心字段:userId/hotelId/botId/botSecret/chatid/status/webhookKey', () => {
    const paths = Object.keys(AibotBinding.schema.paths);
    for (const f of ['userId', 'hotelId', 'botId', 'botSecret', 'chatid', 'status', 'webhookKey', 'bindingCodeHash', 'bindingCodeExpireAt', 'activatedAt', 'lastMsgAt']) {
      assert.ok(paths.includes(f), `缺少字段 ${f}`);
    }
  });

  it('status 枚举: pending | active | invalid', () => {
    const enumVals = AibotBinding.schema.paths.status.enumValues;
    assert.deepEqual(enumVals.sort(), ['active', 'invalid', 'pending']);
  });

  it('唯一索引: hotelId + botId 组合唯一(一店一机器人);hotelId 单列索引用于查询', () => {
    const idx = AibotBinding.schema.indexes();
    const combo = idx.find((i) => JSON.stringify(i[0]).includes('hotelId') && JSON.stringify(i[0]).includes('botId') && i[1]?.unique === true);
    assert.ok(combo, 'hotelId+botId 组合唯一索引缺失');
    assert.ok(idx.some((i) => JSON.stringify(i[0]) === '{"hotelId":1}'), 'hotelId 单列索引缺失');
  });

  it('botSecret/webhookKey 默认查询不吐密文(select:false 行为)', async () => {
    const mongoose = (await import('mongoose')).default;
    const uri = process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27018/hotelradar_test';
    await mongoose.connect(uri);
    try {
      const doc = await AibotBinding.create({
        userId: new mongoose.Types.ObjectId(),
        hotelId: `HOTEL-SEL-${Date.now()}`,
        botId: 'bot-sel-test',
        botSecret: 'SECRET-PLAIN-TEXT',
        webhookKey: 'WEBHOOK-PLAIN-KEY',
      });
      const found = await AibotBinding.findOne({ _id: doc._id });
      assert.equal(found.botSecret, undefined, '默认查询不得返回 botSecret');
      assert.equal(found.webhookKey, undefined, '默认查询不得返回 webhookKey');
      const explicit = await AibotBinding.findOne({ _id: doc._id }).select('+botSecret +webhookKey');
      assert.equal(explicit.botSecret, 'SECRET-PLAIN-TEXT');
      assert.equal(explicit.webhookKey, 'WEBHOOK-PLAIN-KEY');
      await doc.deleteOne();
    } finally {
      await mongoose.disconnect();
    }
  });
});

describe('绑定口令 bindingCode', () => {
  it('generateBindingCode 生成 HR-XXXX 形态:6 位大写字母数字,易口播', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateBindingCode();
      assert.match(code, /^HR-[A-Z0-9]{6}$/);
    }
  });

  it('normalizeBindingCode:容忍小写/空格/缺前缀,统一归一化', () => {
    assert.equal(normalizeBindingCode('hr-ab12cd'), 'HR-AB12CD');
    assert.equal(normalizeBindingCode(' AB12CD '), 'HR-AB12CD');
    assert.equal(normalizeBindingCode('hr-ab 12cd'), 'HR-AB12CD');
  });

  it('normalizeBindingCode:非法输入返回 null', () => {
    assert.equal(normalizeBindingCode(''), null);
    assert.equal(normalizeBindingCode('hr-abc'), null);
    assert.equal(normalizeBindingCode('hr-ABCDEFG'), null);
    assert.equal(normalizeBindingCode('随便说'), null);
  });

  it('hashBindingCode:确定性与非明文(isBindingCodeValid 校验链的基础)', () => {
    const code = 'HR-TEST99';
    assert.equal(hashBindingCode(code), hashBindingCode(code), '哈希必须确定');
    assert.notEqual(hashBindingCode(code), code, '不得明文存储口令');
    assert.equal(hashBindingCode(''), hashBindingCode(''), '空输入也有稳定哈希');
  });

  it('isBindingCodeValid:匹配+未过期 → true;过期/不匹配/无口令 → false', () => {
    const code = 'HR-TEST99';
    const hash = hashBindingCode(code);
    const fresh = { bindingCodeHash: hash, bindingCodeExpireAt: new Date(Date.now() + BINDING_CODE_TTL_MS) };
    const expired = { bindingCodeHash: hash, bindingCodeExpireAt: new Date(Date.now() - 1000) };
    const wrong = { bindingCodeHash: hashBindingCode('HR-WRONG1'), bindingCodeExpireAt: new Date(Date.now() + BINDING_CODE_TTL_MS) };
    assert.equal(isBindingCodeValid(fresh, code), true);
    assert.equal(isBindingCodeValid(expired, code), false, '过期口令拒绝');
    assert.equal(isBindingCodeValid(wrong, code), false, '口令不匹配拒绝');
    assert.equal(isBindingCodeValid(null, code), false, '无绑定记录拒绝');
    assert.equal(isBindingCodeValid({ bindingCodeHash: '', bindingCodeExpireAt: null }, code), false, '未生成口令拒绝');
  });

  it('isBindingCodeExpired:过期判定基于 bindingCodeExpireAt', () => {
    assert.equal(isBindingCodeExpired({ bindingCodeExpireAt: new Date(Date.now() - 1000) }), true);
    assert.equal(isBindingCodeExpired({ bindingCodeExpireAt: new Date(Date.now() + 60_000) }), false);
    assert.equal(isBindingCodeExpired({ bindingCodeExpireAt: null }), true, '无过期时间视为过期(不可用)');
  });
});
