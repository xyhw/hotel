import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// 出站模块:把告警内容通过连接池的 WSClient 主动推到群(sendMessage)。
// 这里测「消息构造正确 + 走池取对连接」,不真连企微。
import { sendAibotAlertCard, buildAlertCardPayload } from '../src/aibot/outbound.mjs';
import { AibotConnectionPool, createFakeWsClientForTest } from '../src/aibot/connectionPool.mjs';

const BINDING = {
  hotelId: 'WYN123',
  hotelName: '汉庭·郑州测试店',
  chatid: 'CHAT-1',
  status: 'active',
  botId: 'bot-1',
  webhookKey: '',
};

const ALERT = {
  content: '🔴【价格告警】价格波动提醒\n汉庭·郑州测试店 价格变动幅度 >= 5 / 当前值 12.4% / 最低价 ¥434',
  type: 'price_change',
  severity: 'high',
  ruleName: '价格波动提醒',
  latest: { hotelId: 'WYN123', hotelName: '汉庭·郑州测试店', minPrice: 434 },
};

describe('buildAlertCardPayload', () => {
  it('构造 markdown 主动推送 payload:chatid + chat_type=2(群)', () => {
    const p = buildAlertCardPayload(BINDING, ALERT);
    assert.equal(p.chatid, 'CHAT-1');
    assert.equal(p.chat_type, 2);
    assert.equal(p.msgtype, 'markdown');
    assert.match(p.markdown.content, /价格告警/);
  });

  it('markdown 内容带上告警正文', () => {
    const p = buildAlertCardPayload(BINDING, ALERT);
    assert.match(p.markdown.content, /汉庭·郑州测试店/);
    assert.match(p.markdown.content, /¥434/);
  });
});

describe('sendAibotAlertCard', () => {
  let pool;
  let fakeClients;

  beforeEach(() => {
    fakeClients = [];
    pool = new AibotConnectionPool({
      clientFactory: (opts) => {
        const c = createFakeWsClientForTest(opts);
        // 给假客户端挂 sendMessage 记录器
        c.sentMessages = [];
        c.sendMessage = async (chatid, body) => {
          c.sentMessages.push({ chatid, body });
          return { headers: {}, errcode: 0, errmsg: 'ok' };
        };
        fakeClients.push(c);
        return c;
      },
    });
  });

  afterEach(async () => {
    await pool?.stop();
  });

  it('绑定激活且池里有连接:sendMessage 到绑定 chatid,返回 ok', async () => {
    await pool.ensure({ botId: 'bot-1', secret: 's' });
    const res = await sendAibotAlertCard(BINDING, ALERT, { pool });
    assert.equal(res.ok, true);
    assert.equal(fakeClients.length, 1);
    assert.equal(fakeClients[0].sentMessages.length, 1);
    assert.equal(fakeClients[0].sentMessages[0].chatid, 'CHAT-1');
    assert.equal(fakeClients[0].sentMessages[0].body.msgtype, 'markdown');
  });

  it('池里没有该 bot 连接:返回 ok:false(带原因),不抛异常', async () => {
    const res = await sendAibotAlertCard(BINDING, ALERT, { pool });
    assert.equal(res.ok, false);
    assert.match(res.error, /连接|未建立/);
  });

  it('绑定未激活(无 chatid):直接拒绝,不动连接', async () => {
    const res = await sendAibotAlertCard({ ...BINDING, status: 'pending', chatid: '' }, ALERT, { pool });
    assert.equal(res.ok, false);
    assert.match(res.error, /未激活/);
    assert.equal(fakeClients.length, 0);
  });

  it('sendMessage 抛错(errcode!=0):返回 ok:false 带 errcode', async () => {
    await pool.ensure({ botId: 'bot-1', secret: 's' });
    fakeClients[0].sendMessage = async () => ({ headers: {}, errcode: 9300, errmsg: 'api freq out of limit' });
    const res = await sendAibotAlertCard(BINDING, ALERT, { pool });
    assert.equal(res.ok, false);
    assert.match(res.error, /9300/);
  });
});
