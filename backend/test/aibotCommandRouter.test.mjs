import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// 命令路由:纯函数核心,依赖注入(db 查询/时间),不依赖真连接。
// 守护进程把 frame 交给 handleAibotCommand,拿到回复指令(回复 or 主动推送 or 无操作)。
import {
  parseCommand,
  handleAibotCommand,
  extractMentionText,
  HANDLER_NO_REPLY,
} from '../src/aibot/commandRouter.mjs';

// ---- 依赖注入桩 ----
function makeDeps(overrides = {}) {
  return {
    // 按口令找 pending 绑定
    findPendingByCode: async () => null,
    // 按 chatid 找 active 绑定
    findActiveByChatid: async () => null,
    // 激活绑定(写 chatid、状态、清口令)
    activateBinding: async () => {},
    // 查酒店今日价格
    getTodayPrice: async () => null,
    // 查竞对对比
    getCompetitorCompare: async () => null,
    // 查最近告警
    getRecentAlerts: async () => [],
    now: () => new Date('2026-09-27T12:00:00Z'),
    ...overrides,
  };
}

const FRAME = (content, extra = {}) => ({
  botId: 'bot-1',
  event: 'message.text',
  frame: {
    body: {
      msgid: 'm1',
      chatid: 'CHAT-1',
      chattype: 'group',
      from: { userid: 'user-1' },
      msgtype: 'text',
      text: { content },
    },
    headers: { req_id: 'req-1' },
  },
  ...extra,
});

describe('extractMentionText', () => {
  it('剥离 @机器人 前缀,取指令文本', () => {
    assert.equal(extractMentionText('@HotelRadar 价格'), '价格');
    assert.equal(extractMentionText('@HotelRadar  绑定 HR-AB12CD'), '绑定 HR-AB12CD');
  });

  it('容忍机器人名变体与多余空白', () => {
    assert.equal(extractMentionText('@hotelradar 竞对'), '竞对');
    assert.equal(extractMentionText('  @HotelRadar   告警  '), '告警');
  });

  it('非 @ 前缀消息返回 null(单聊/纯文本)', () => {
    assert.equal(extractMentionText('价格'), null);
    assert.equal(extractMentionText(''), null);
  });
});

describe('parseCommand', () => {
  it('识别主指令与参数', () => {
    let c = parseCommand('价格');
    assert.equal(c.cmd, 'price');
    c = parseCommand('今日价格');
    assert.equal(c.cmd, 'price');
    c = parseCommand('绑定 HR-AB12CD');
    assert.equal(c.cmd, 'bind');
    assert.equal(c.code, 'HR-AB12CD');
    c = parseCommand('解绑');
    assert.equal(c.cmd, 'unbind');
    c = parseCommand('竞对价格');
    assert.equal(c.cmd, 'competitor');
    c = parseCommand('最新告警');
    assert.equal(c.cmd, 'alerts');
    c = parseCommand('帮助');
    assert.equal(c.cmd, 'help');
  });

  it('未知指令 → help 引导', () => {
    const c = parseCommand('今天天气怎么样');
    assert.equal(c.cmd, 'help');
  });

  it('绑定指令:口令缺失/非法 → bind_usage', () => {
    const c = parseCommand('绑定');
    assert.equal(c.cmd, 'bind_usage');
    const bad = parseCommand('绑定 ABC123XYZ');
    assert.equal(bad.cmd, 'bind_usage');
  });

  it('绑定指令容错:无空格/中英文冒号/小写/夹带说明都能抽出同一口令', () => {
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
      const c = parseCommand(raw);
      assert.equal(c.cmd, 'bind', `应识别为绑定: ${raw}`);
      assert.equal(c.code, expectCode, `口令应归一化: ${raw}`);
    }
  });

  it('用户直接甩口令(漏打「绑定」二字)也能绑定', () => {
    for (const raw of ['HR-ABC123', 'hr-abc123', 'ABC123']) {
      const c = parseCommand(raw);
      assert.equal(c.cmd, 'bind', `裸口令应可绑定: ${raw}`);
      assert.equal(c.code, 'HR-ABC123');
    }
  });

  it('@前缀容错:冒号分隔也可解析(企微客户端可能不带空格)', () => {
    assert.equal(extractMentionText('@酒店助手：价格'), '价格');
    assert.equal(extractMentionText('@酒店助手 价格'), '价格');
    assert.equal(extractMentionText('@酒店助手:绑定HR-ABC123'), '绑定HR-ABC123');
    assert.equal(extractMentionText('@酒店助手'), null, '只有 @ 无指令不回复');
    assert.equal(extractMentionText('没 @ 的普通聊天'), null, '无 @ 不处理');
  });
});

describe('handleAibotCommand 群消息路由', () => {
  const BINDING = {
    hotelId: 'WYN123',
    hotelName: '汉庭·郑州测试店',
    chatid: 'CHAT-1',
    status: 'active',
  };

  it('帮助指令:返回指令列表(未激活也可用)', async () => {
    const out = await handleAibotCommand(FRAME('@HotelRadar 帮助'), makeDeps());
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /价格/);
    assert.match(out.content, /绑定/);
  });

  it('未激活的群发绑定指令,口令校验通过 → 激活并回复确认', async () => {
    const pending = { ...BINDING, status: 'pending', chatid: '', bindingCodeHash: null, bindingCodeExpireAt: new Date(Date.now() + 60000) };
    let activated = null;
    const deps = makeDeps({
      findPendingByCode: async () => pending,
      activateBinding: async (id, chatid) => { activated = { id, chatid }; },
    });
    // 注:isBindingCodeValid 需要 hash,让桩直接返回带匹配 hash 的记录
    const { hashBindingCode } = await import('../src/aibot/bindingCode.mjs');
    pending.bindingCodeHash = hashBindingCode('HR-AB12CD');
    const out = await handleAibotCommand(FRAME('@HotelRadar 绑定 HR-AB12CD'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /汉庭·郑州测试店/);
    assert.equal(activated.chatid, 'CHAT-1');
  });

  it('绑定口令过期 → 提示重新生成', async () => {
    const pending = { ...BINDING, status: 'pending', chatid: '', bindingCodeExpireAt: new Date(Date.now() - 1000) };
    const { hashBindingCode } = await import('../src/aibot/bindingCode.mjs');
    pending.bindingCodeHash = hashBindingCode('HR-AB12CD');
    const deps = makeDeps({ findPendingByCode: async () => pending });
    const out = await handleAibotCommand(FRAME('@HotelRadar 绑定 HR-AB12CD'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /重新生成|已过期/);
  });

  it('绑定口令不匹配 → 拒绝(不激活)', async () => {
    let activated = false;
    const deps = makeDeps({
      findPendingByCode: async () => null,
      activateBinding: async () => { activated = true; },
    });
    const out = await handleAibotCommand(FRAME('@HotelRadar 绑定 HR-AB12CD'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /无效|不正确/);
    assert.equal(activated, false);
  });

  it('价格指令:群已激活 → 回复酒店今日价格', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      getTodayPrice: async (hotelId) => {
        assert.equal(hotelId, 'WYN123');
        return { hotelName: '汉庭·郑州测试店', minPrice: 388, rooms: [{ name: '大床房', minPrice: 388 }, { name: '标间', minPrice: 420 }] };
      },
    });
    const out = await handleAibotCommand(FRAME('@HotelRadar 价格'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /汉庭·郑州测试店/);
    assert.match(out.content, /388/);
    assert.match(out.content, /大床房/);
  });

  it('价格指令:群未激活 → 引导绑定', async () => {
    const deps = makeDeps({ findActiveByChatid: async () => null });
    const out = await handleAibotCommand(FRAME('@HotelRadar 价格'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /绑定/);
  });

  it('竞对指令:返回竞对比价', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      getCompetitorCompare: async () => ({
        rows: [
          { name: '如家·郑州店', minPrice: 420, mine: 388 },
          { name: '维也纳·郑州店', minPrice: 455, mine: 388 },
        ],
      }),
    });
    const out = await handleAibotCommand(FRAME('@HotelRadar 竞对'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /如家/);
    assert.match(out.content, /420/);
  });

  it('告警指令:返回最近告警列表(空则提示无告警)', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      getRecentAlerts: async () => [],
    });
    const out = await handleAibotCommand(FRAME('@HotelRadar 告警'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /暂无|无告警/);
  });

  it('解绑指令:仅激活群可用,解绑后群回到未激活态', async () => {
    let cleared = false;
    const deps = makeDeps({
      findActiveByChatid: async () => BINDING,
      deactivateBinding: async () => { cleared = true; },
    });
    const out = await handleAibotCommand(FRAME('@HotelRadar 解绑'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /已解绑/);
    assert.equal(cleared, true);
  });

  it('指令执行异常 → 不让守护进程崩溃,回复兜底话术', async () => {
    const deps = makeDeps({
      findActiveByChatid: async () => { throw new Error('db down'); },
    });
    const out = await handleAibotCommand(FRAME('@HotelRadar 价格'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /稍后再试|出现错误/);
  });

  it('非群聊消息(单聊) → 返回 NO_REPLY 不处理', async () => {
    const out = await handleAibotCommand(FRAME('@HotelRadar 价格', {
      frame: { body: { chattype: 'single', msgtype: 'text', text: { content: '@HotelRadar 价格' }, from: { userid: 'u1' } } },
    }), makeDeps());
    assert.equal(out, HANDLER_NO_REPLY);
  });
});
