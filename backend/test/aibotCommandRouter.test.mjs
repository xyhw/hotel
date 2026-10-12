import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// 命令路由:纯函数核心,依赖注入(db 查询/时间),不依赖真连接。
// 守护进程把 frame 交给 handleAibotCommand,拿到回复指令(回复 or 主动推送 or 无操作)。
import {
  parseIntent,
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

// 注:意图解析的详尽矩阵已迁移到 aibotIntent.test.mjs,
// 本文件只保留路由必需的连带验证,避免同一断言两处维护。
describe('parseIntent 与路由的衔接', () => {
  it('识别主指令与参数', () => {
    assert.equal(parseIntent('价格').intent, 'price');
    assert.equal(parseIntent('今日价格').intent, 'price');
    const bind = parseIntent('绑定 HR-AB12CD');
    assert.equal(bind.intent, 'bind');
    assert.equal(bind.code, 'HR-AB12CD');
    assert.equal(parseIntent('解绑').intent, 'unbind');
    assert.equal(parseIntent('竞对价格').intent, 'competitor');
    assert.equal(parseIntent('最新告警').intent, 'alerts');
    assert.equal(parseIntent('帮助').intent, 'help');
  });

  it('未知指令 → unknown(由路由层给引导文案)', () => {
    assert.equal(parseIntent('今天天气怎么样').intent, 'unknown');
  });

  it('绑定指令:口令缺失/非法 → bind_usage', () => {
    assert.equal(parseIntent('绑定').intent, 'bind_usage');
    assert.equal(parseIntent('绑定 ABC123XYZ').intent, 'bind_usage');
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
    // 数据隔离:群内查询按绑定归属账号取数,桩也必须带 userId
    userId: 'u1',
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
      getTodayPrice: async (userId, hotelId) => {
        assert.equal(userId, 'u1');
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

  it('听不懂时列出完整可用指令,而不是只给三条示例', async () => {
    const out = await handleAibotCommand(FRAME('@HotelRadar 今天天气怎么样'), makeDeps());
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /没太听懂/);
    assert.match(out.content, /价格/);
    assert.match(out.content, /竞对/);
    assert.match(out.content, /本群酒店/);
  });

  it('只 @ 机器人、后面没跟指令 → 列出可用指令', async () => {
    const out = await handleAibotCommand(FRAME('@酒店助手'), makeDeps());
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /可用指令/);
    assert.match(out.content, /概览/);
    assert.match(out.content, /绑定/);
  });

  it('群里没 @ 的普通聊天仍不回复', async () => {
    const out = await handleAibotCommand(FRAME('今天价格怎么样'), makeDeps());
    assert.equal(out, HANDLER_NO_REPLY);
  });

  it('单聊消息放行到单聊分支(未配对 → 给配对口令引导)', async () => {
    const deps = makeDeps();
    // 单聊身份查询走独立 deps;未配对时返回 null
    deps.findIdentity = async () => null;
    const out = await handleAibotCommand(FRAME('@HotelRadar 价格', {
      frame: { body: { chattype: 'single', msgtype: 'text', text: { content: '@HotelRadar 价格' }, from: { userid: 'u1' } } },
    }), deps);
    assert.notEqual(out, HANDLER_NO_REPLY);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /配对/);
  });

  it('单聊已配对乱词 → 引导语 + 个人版帮助(与群聊 unknownHint 同构)', async () => {
    const deps = makeDeps({
      findIdentity: async () => ({ status: 'active', userId: 'u1' }),
      listUserHotels: async () => [{ hotelId: 'WYN1', hotelName: '测试店' }],
    });
    const out = await handleAibotCommand(FRAME('今天天气怎么样', {
      frame: { body: { chattype: 'single', msgtype: 'text', text: { content: '今天天气怎么样' }, from: { userid: 'u1' } } },
    }), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /没太听懂/, '乱词先给引导语,不只甩菜单');
    assert.match(out.content, /个人版/, '跟单聊人话版帮助');
    assert.match(out.content, /全部门店/, '帮助含核心指令');
  });
});

describe('群消息记录(二期任务闭环管道)', () => {
  it('群消息记录 chatid + from.userid + intent(概览)', async () => {
    const logged = [];
    const deps = makeDeps({ logGroupMsg: async (...a) => { logged.push(a); } });
    await handleAibotCommand(FRAME('@HotelRadar 概览'), deps);
    assert.equal(logged.length, 1, '非 unknown 指令应记录一次');
    assert.equal(logged[0][0], 'CHAT-1', '第一个参数是 chatid');
    assert.equal(logged[0][1], 'user-1', '第二个参数是发言者 from.userid');
    assert.equal(logged[0][2], 'overview', '第三个参数是解析出的 intent');
  });

  it('帮助指令也记录(help 属非 unknown)', async () => {
    const logged = [];
    const deps = makeDeps({ logGroupMsg: async (...a) => { logged.push(a); } });
    await handleAibotCommand(FRAME('@HotelRadar 帮助'), deps);
    assert.equal(logged.length, 1);
    assert.equal(logged[0][2], 'help');
  });

  it('unknown intent → 不记录', async () => {
    const logged = [];
    const deps = makeDeps({ logGroupMsg: async (...a) => { logged.push(a); } });
    await handleAibotCommand(FRAME('@HotelRadar 今天天气怎么样'), deps);
    assert.equal(logged.length, 0, 'unknown 不应记录');
  });

  it('logGroupMsg 抛错不影响回复', async () => {
    const deps = makeDeps({ logGroupMsg: async () => { throw new Error('db down'); } });
    const out = await handleAibotCommand(FRAME('@HotelRadar 帮助'), deps);
    assert.equal(out.kind, 'reply');
    assert.match(out.content, /指令|价格/);
  });

  it('deps 未提供 logGroupMsg 时不报错(兼容旧桩)', async () => {
    const out = await handleAibotCommand(FRAME('@HotelRadar 帮助'), makeDeps());
    assert.equal(out.kind, 'reply');
  });
});
