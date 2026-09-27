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
    this.clients = new Map(); // botId -> { client, secret }
    this.messageHandlers = [];
  }

  // 为机器人确保连接存在;secret 变更则重建(先断旧)。
  async ensure({ botId, secret, ...rest }) {
    if (!botId) throw new Error('botId 不能为空');
    if (!secret) throw new Error('secret 不能为空');
    const existing = this.clients.get(botId);
    if (existing) {
      if (existing.secret === secret) return { botId, reused: true };
      // secret 变更:断开旧连接,走新建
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
    this.clients.set(botId, { client, secret });
    // SDK 事件名:message.text / message.image / event.enter_chat / event.template_card_event ...
    // 统一转发:给每个已知事件挂一次代理,帧内带 botId 归属。
    const knownEvents = [
      'message.text', 'message.image', 'message.mixed', 'message.voice', 'message.file', 'message.video',
      'event.enter_chat', 'event.template_card_event', 'event.feedback_event', 'event.disconnected_event',
      'authenticated',
    ];
    for (const evt of knownEvents) {
      client.on?.(evt, (frame) => {
        for (const fn of this.messageHandlers) {
          fn({ botId, event: evt, frame });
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
