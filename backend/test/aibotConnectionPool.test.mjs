import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// 连接池被测单元:管理多机器人(每酒店一个 botId)的 WSClient 生命周期。
// 测试不真连企业微信:通过工厂注入假 WSClient。
import {
  AibotConnectionPool,
  createFakeWsClientForTest,
  resetAibotPoolForTest,
} from '../src/aibot/connectionPool.mjs';

function fakeClientFactory() {
  const clients = [];
  return {
    clients,
    factory(opts) {
      const c = createFakeWsClientForTest(opts);
      clients.push(c);
      return c;
    },
  };
}

describe('AibotConnectionPool 连接池', () => {
  let pool;
  let fx;

  beforeEach(() => {
    fx = fakeClientFactory();
    pool = new AibotConnectionPool({ clientFactory: fx.factory });
  });

  afterEach(async () => {
    await pool?.stop();
    resetAibotPoolForTest();
  });

  it('ensure(bot) 为新机器人建立连接并 connect', async () => {
    const p = await pool.ensure({ botId: 'bot-a', secret: 's1' });
    assert.equal(p.botId, 'bot-a');
    assert.equal(fx.clients.length, 1);
    assert.equal(fx.clients[0].connectCalls, 1);
    assert.ok(pool.has('bot-a'));
  });

  it('ensure(bot) 同机器人幂等:已认证连接不重复建', async () => {
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    // 模拟真实上线序列:认证成功后 alive=true(未认证的连接会被视为已死而重建)
    fx.clients[0].emitFrame('authenticated', {});
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    assert.equal(fx.clients.length, 1);
  });

  it('secret 未变但连接已死(被踢/断线):重建而非复用', async () => {
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    fx.clients[0].emitFrame('authenticated', {});
    fx.clients[0].emitFrame('disconnected', {}); // 被服务端踢掉
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    assert.equal(fx.clients.length, 2, '死连接必须重建,否则守护进程永久失联');
    assert.equal(fx.clients[0].disconnectCalls, 1, '旧死连接应被断开');
  });

  it('secret 变更时重建连接:旧连接 disconnect,新连接 connect', async () => {
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    await pool.ensure({ botId: 'bot-a', secret: 's2' });
    assert.equal(fx.clients.length, 2);
    assert.equal(fx.clients[0].disconnectCalls, 1, '旧连接必须被主动断开');
    assert.equal(fx.clients[1].connectCalls, 1);
  });

  it('get(botId) 返回已建立的连接', async () => {
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    const c = pool.get('bot-a');
    assert.ok(c);
    assert.equal(c.opts.botId, 'bot-a');
  });

  it('get 未存在的 botId 返回 null', () => {
    assert.equal(pool.get('nope'), null);
  });

  it('remove(botId) 断开并移除连接', async () => {
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    await pool.remove('bot-a');
    assert.equal(fx.clients[0].disconnectCalls, 1);
    assert.equal(pool.has('bot-a'), false);
  });

  it('stop() 断开全部连接并清空池', async () => {
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    await pool.ensure({ botId: 'bot-b', secret: 's2' });
    await pool.stop();
    assert.equal(fx.clients[0].disconnectCalls, 1);
    assert.equal(fx.clients[1].disconnectCalls, 1);
    assert.equal(pool.size(), 0);
  });

  it('ensure 缺 botId/secret 时抛错,不建连接', async () => {
    await assert.rejects(() => pool.ensure({ botId: '', secret: 's' }), /botId/);
    await assert.rejects(() => pool.ensure({ botId: 'a', secret: '' }), /secret/);
    assert.equal(fx.clients.length, 0);
  });

  it('转发事件:假客户端 emit message.text,池按 botId 透传到订阅者', async () => {
    const seen = [];
    pool.onMessage((frame) => { seen.push(frame); });
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    fx.clients[0].emitFrame('message.text', { body: { text: { content: '@bot 价格' } } });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].botId, 'bot-a');
    assert.equal(seen[0].event, 'message.text');
  });

  it('转发事件:连接断开事件(disconnected_event)归一化后透传给订阅者', async () => {
    const seen = [];
    pool.onMessage((frame) => { seen.push(frame); });
    await pool.ensure({ botId: 'bot-a', secret: 's1' });
    fx.clients[0].emitFrame('event.disconnected_event', { body: { event: { eventtype: 'disconnected_event' } } });
    assert.equal(seen.length, 1);
    // 事件名归一化:去掉 'event.' 前缀,消费端(daemon)按裸名比较
    assert.equal(seen[0].event, 'disconnected_event');
  });
});

describe('AibotConnectionPool 真实工厂(不连接)', () => {
  it('默认工厂为 SDK WSClient 的包装(仅构造,不 connect)', async () => {
    const pool = new AibotConnectionPool();
    const p = await pool.ensure({ botId: 'real', secret: 'real', autoConnect: false });
    // 构造即成功,未 connect(不真连企业微信)
    assert.equal(p.botId, 'real');
    assert.ok(pool.has('real'));
    await pool.stop();
  });
});
