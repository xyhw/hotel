// 语义意图解析:同义词覆盖 + 包含匹配 + 槽位抽取 + 未知分流。
// 这是「用户怎么说」与「系统怎么做」之间的翻译层,不含任何 IO。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseIntent, extractMentionText } from '../src/aibot/commandRouter.mjs';

// 便捷断言:只关心意图
function intentOf(text) {
  return parseIntent(text).intent;
}

describe('parseIntent 精确匹配(首词命中)', () => {
  it('主指令与既有别名保持不变', () => {
    const cases = {
      价格: 'price',
      房价: 'price',
      今日价格: 'price',
      最低价: 'price',
      多少钱: 'price',
      竞对: 'competitor',
      竞对价格: 'competitor',
      竞争对手: 'competitor',
      比价: 'competitor',
      告警: 'alerts',
      预警: 'alerts',
      最新告警: 'alerts',
      我的酒店: 'myhotels',
      酒店列表: 'myhotels',
      我的店: 'myhotels',
      解绑: 'unbind',
      解除绑定: 'unbind',
      帮助: 'help',
      指令: 'help',
      怎么用: 'help',
      你能干什么: 'help',
    };
    for (const [text, expected] of Object.entries(cases)) {
      assert.equal(intentOf(text), expected, `「${text}」应解析为 ${expected}`);
    }
  });
});

describe('parseIntent 包含匹配(口语化整句)', () => {
  it('整句包含别名时也能识别', () => {
    const cases = {
      '今天价格怎么样': 'price',
      '我们的房价是多少呀': 'price',
      '帮我看下竞对': 'competitor',
      '最近有没有告警': 'alerts',
      '把我的酒店列出来': 'myhotels',
    };
    for (const [text, expected] of Object.entries(cases)) {
      assert.equal(intentOf(text), expected, `「${text}」应解析为 ${expected}`);
    }
  });

  it('长别名优先,避免「竞对价格」被「价格」抢走', () => {
    assert.equal(intentOf('竞对价格多少'), 'competitor');
    assert.equal(intentOf('看看竞对价格'), 'competitor');
    assert.equal(intentOf('竞争对手的价格'), 'competitor');
  });

  it('单字别名不参与包含匹配(避免误判)', () => {
    // 「选」「看」等单字别名只允许精确首词命中,藏在句子里不算
    assert.equal(intentOf('我觉得应该看看房价'), 'price');
  });
});

describe('parseIntent 未知分流', () => {
  it('完全不相关的话 → unknown(不再直接回落 help)', () => {
    assert.equal(intentOf('今天天气怎么样'), 'unknown');
    assert.equal(intentOf('你是谁'), 'unknown');
    assert.equal(intentOf('随便说点什么'), 'unknown');
  });

  it('空输入与纯空白 → unknown', () => {
    assert.equal(intentOf(''), 'unknown');
    assert.equal(intentOf('   '), 'unknown');
  });
});

describe('parseIntent 绑定容错(回归)', () => {
  it('含「绑定/关联」的句子抽出同一口令', () => {
    const expectCode = 'HR-ABC123';
    const cases = [
      '绑定 HR-ABC123',
      '绑定HR-ABC123',
      '绑定：HR-ABC123',
      '绑定:hr-abc123',
      '绑定：HR abc123',
      '关联 HR-ABC123',
      '请帮我绑定本店口令 HR-ABC123 谢谢',
    ];
    for (const raw of cases) {
      const r = parseIntent(raw);
      assert.equal(r.intent, 'bind', `应识别为绑定: ${raw}`);
      assert.equal(r.code, expectCode, `口令应归一化: ${raw}`);
    }
  });

  it('裸口令也可绑定', () => {
    for (const raw of ['HR-ABC123', 'hr-abc123', 'ABC123']) {
      const r = parseIntent(raw);
      assert.equal(r.intent, 'bind', `裸口令应可绑定: ${raw}`);
      assert.equal(r.code, 'HR-ABC123');
    }
  });

  it('说了绑定但口令缺失/非法 → bind_usage', () => {
    assert.equal(intentOf('绑定'), 'bind_usage');
    assert.equal(intentOf('绑定 ABC123XYZ'), 'bind_usage');
  });

  it('别名表里的「绑定」不会绕过口令抽取', () => {
    const r = parseIntent('绑定');
    assert.equal(r.intent, 'bind_usage');
  });
});

describe('parseIntent 槽位抽取', () => {
  it('门店序号 index(用于多店群指定门店)', () => {
    assert.equal(parseIntent('价格 2').slots.index, 2);
    assert.equal(parseIntent('看第 3 家').slots.index, 3);
    assert.equal(parseIntent('价格').slots.index, undefined, '不带序号时不产生槽位');
  });

  it('未来天数 days(供未来价格指令使用)', () => {
    assert.equal(parseIntent('未来3天').slots.days, 3);
    assert.equal(parseIntent('未来7天').slots.days, 7);
    assert.equal(parseIntent('未来 5 天').slots.days, 5);
  });

  it('days 不会污染 index(「未来7天」的 7 不是门店序号)', () => {
    const r = parseIntent('未来7天');
    assert.equal(r.slots.days, 7);
    assert.equal(r.slots.index, undefined);
  });

  it('序号超出合理范围不采纳(防误读价格数字)', () => {
    assert.equal(parseIntent('价格 388').slots.index, undefined);
    assert.equal(parseIntent('价格 0').slots.index, undefined);
  });
});

describe('parseIntent 与 extractMentionText 串联', () => {
  it('@机器人 前缀剥离后再解析', () => {
    const spoken = extractMentionText('@酒店助手 今天价格怎么样');
    assert.equal(spoken, '今天价格怎么样');
    assert.equal(parseIntent(spoken).intent, 'price');
  });

  it('无 @ 前缀的消息不进入解析流程', () => {
    assert.equal(extractMentionText('今天价格怎么样'), null);
  });
});

describe('parseIntent 输出结构稳定', () => {
  it('始终返回 intent 与 slots 字段', () => {
    for (const text of ['价格', '今天天气', '', '绑定 HR-ABC123']) {
      const r = parseIntent(text);
      assert.equal(typeof r.intent, 'string');
      assert.equal(typeof r.slots, 'object');
      assert.notEqual(r.slots, null);
    }
  });
});