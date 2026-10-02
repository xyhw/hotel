// src/aibot/connectionPool.mjs
// 智能机器人(aibot)连接池:按 botId 维护 WSClient 生命周期。
// 官方约束:同一机器人同一时间只能保持 1 条有效长连接(新连接踢旧连接),
// 因此每 botId 恰好一个 client;不同酒店组织各自建机器人,连接池随绑定数线性扩展。

import AiBot from '@wecom/aibot-node-sdk';

// 测试钩子:构造一个行为可控的假 WSClient,记录 connect/disconnect 调用并可手动派发帧。
export function createFakeWsClientForTest(opts = {}) {
  const listeners = new Map();
  const client = {
    opts,
    connectCalls: 0,
    disconnectCalls: 0,
    isConnected: true,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
      return client;
    },
    emitFrame(event, frame) {
      for (const fn of listeners.get(event) || []) fn(frame);
    },
    connect() { client.connectCalls++; return client; },
    disconnect() { client.disconnectCalls++; return client; },
  };
  return client;
}

// 默认工厂:包一层 SDK 的 WSClient(不自动连接,由池统一 connect)
function defaultClientFactory(opts) {
  return new AiBot.WSClient(opts);
}

export class AibotConnectionPool {
  constructor({ clientFactory = defaultClientFactory } = {}) {
    this.clientFactory = clientFactory;
    this.clients = new Map(); // botId -> { client, secret, alive }
    this.messageHandlers = [];
  }

  // 为机器人确保连接存在;secret 变更则重建(先断旧);
  // 同密钥但连接已死(被踢/断线)也重建——SDK 对 disconnected_event 不自动重连,
  // 不重建会导致守护进程永久失联(只能人为重启恢复)。
  async ensure({ botId, secret, ...rest }) {
    if (!botId) throw new Error('botId 不能为空');
    if (!secret) throw new Error('secret 不能为空');
    const existing = this.clients.get(botId);
    if (existing) {
      if (existing.secret === secret && existing.alive) return { botId, reused: true };
      // secret 变更或连接已死:断开旧连接,走新建
      this.#detach(botId, existing.client);
      try { existing.client.disconnect?.(); } catch { /* 忽略断开异常 */ }
    }
    const client = this.clientFactory({ botId, secret, autoConnect: false, ...rest });
    this.#attach(botId, secret, client);
    client.connect?.();
    return { botId, reused: false };
  }

  get(botId) {
    return this.clients.get(botId)?.client || null;
  }

  has(botId) {
    return this.clients.has(botId);
  }

  size() {
    return this.clients.size;
  }

  async remove(botId) {
    const entry = this.clients.get(botId);
    if (!entry) return false;
    this.#detach(botId, entry.client);
    try { entry.client.disconnect?.(); } catch { /* 忽略断开异常 */ }
    return true;
  }

  async stop() {
    for (const [botId, entry] of [...this.clients.entries()]) {
      this.#detach(botId, entry.client);
      try { entry.client.disconnect?.(); } catch { /* 忽略断开异常 */ }
    }
    this.clients.clear();
  }

  // 订阅所有连接的所有事件帧(守护进程命令路由用)
  onMessage(fn) {
    this.messageHandlers.push(fn);
    return () => {
      this.messageHandlers = this.messageHandlers.filter((x) => x !== fn);
    };
  }

  #attach(botId, secret, client) {
    this.clients.set(botId, { client, secret, alive: false });
    // 存活标记:SDK 事件 connected/authenticated → 活;disconnected → 死。
    // ensure() 用 alive 判断同密钥旧连接是否还能复用。
    client.on?.('connected', () => {
      const entry = this.clients.get(botId);
      if (entry && entry.client === client) entry.alive = true;
    });
    client.on?.('authenticated', () => {
      const entry = this.clients.get(botId);
      if (entry && entry.client === client) entry.alive = true;
    });
    client.on?.('disconnected', () => {
      const entry = this.clients.get(botId);
      if (entry && entry.client === client) entry.alive = false;
    });
    // SDK 事件名:message.text / message.image / event.enter_chat / event.template_card_event ...
    // 统一转发:给每个已知事件挂一次代理,帧内带 botId 归属。
    // 事件名统一为不带 'event.' 前缀的形式(disconnected_event / enter_chat 等),
    // 消费端(daemon.mjs)按这个统一名比较,避免前缀不一致造成死分支。
    const knownEvents = [
      'message.text', 'message.image', 'message.mixed', 'message.voice', 'message.file', 'message.video',
      'event.enter_chat', 'event.template_card_event', 'event.feedback_event', 'event.disconnected_event',
      'authenticated',
    ];
    for (const evt of knownEvents) {
      client.on?.(evt, (frame) => {
        // 去掉 'event.' 前缀,统一为 daemon.mjs 消费端已使用的短名
        const normalized = evt.startsWith('event.') ? evt.slice(6) : evt;
        for (const fn of this.messageHandlers) {
          fn({ botId, event: normalized, frame });
        }
      });
    }
  }

  #detach(botId, client) {
    this.clients.delete(botId);
  }
}

// 测试便利:模块级默认池(守护进程单例)
let globalPool = null;
export function getAibotPool() {
  if (!globalPool) globalPool = new AibotConnectionPool();
  return globalPool;
}
export function resetAibotPoolForTest() {
  if (globalPool) { globalPool.stop?.(); }
  globalPool = null;
}
