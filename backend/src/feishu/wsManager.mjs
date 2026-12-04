// src/feishu/wsManager.mjs
// 飞书长连接管理器（WSClient 连接池）：
// 基于 @larksuiteoapi/node-sdk 维护各自建应用与飞书网关的 WebSocket 全双工通道。
// 职责：
//   1. 按 appId 维护单例长连接实例，防止同凭证并发连接导致事件冲突
//   2. 订阅 im.message.receive_v1 事件并交由 eventRouter 调度
//   3. 汇报连接状态（active / disconnected / error）及 lastConnectedAt，同步回写 FeishuApp 模型
//   4. 进程退出平滑断开（cleanup）

import * as Lark from '@larksuiteoapi/node-sdk';
import { handleFeishuMessageEvent, handleFeishuChatAccessEvent } from './eventRouter.mjs';
import { handleFeishuBotMenuEvent } from './menuHandler.mjs';
import { handleFeishuCardActionEvent } from './cardActionHandler.mjs';
import FeishuApp from '../models/FeishuApp.mjs';
import { buildDbDeps } from '../aibot/daemon.mjs';
import { assertDepsContract } from '../aibot/depsContract.mjs';
import { shouldProcessMessage } from '../util/messageDedup.mjs';

// 飞书链路业务依赖（与企微 daemon 同源——内容生产层单源，渠道只做渲染投递）：
// 2026-10-17 真实事故：曾只注入身份适配器，listUserHotels 等业务函数全空，
// 导致已配对用户发指令被回「你还没有监控中的门店」。
// 剔除企微身份三键（findIdentity/findPendingIdentityByCode/activateIdentity）——
// 身份由 eventRouter 的 buildFeishuDeps 飞书适配器负责，企微版会污染飞书身份查找。
let cachedFeishuBusinessDeps = null;
export async function getFeishuBusinessDeps() {
  if (!cachedFeishuBusinessDeps) {
    // 显式剔除而非 rest 解构：rest 会产生“已声明未使用”的占位变量，静态检查误报。
    const allDeps = await buildDbDeps();
    const business = { ...allDeps };
    delete business.findIdentity;
    delete business.findPendingIdentityByCode;
    delete business.activateIdentity;
    // 护栏：契约不完整立即报错并点名——杜绝「能连但不会干活」的静默降级
    cachedFeishuBusinessDeps = assertDepsContract(business, { label: 'feishu-channel' });
  }
  return cachedFeishuBusinessDeps;
}

// 连接池映射：appId -> { client, wsClient, status: 'connecting'|'connected'|'closed'|'error', startedAt, error }
const activeConnections = new Map();

// 测试钩子：可注入模拟 WSClient 工厂
let mockWsClientFactory = null;
export function setMockWsClientFactoryForTest(factory) {
  mockWsClientFactory = factory;
}

export function getActiveConnectionStatus(appId) {
  const item = activeConnections.get(appId);
  if (!item) return { status: 'idle' };
  return {
    status: item.status,
    startedAt: item.startedAt,
    lastError: item.error || '',
  };
}

export function listAllConnectionStatuses() {
  const result = [];
  for (const [appId, item] of activeConnections.entries()) {
    result.push({
      appId,
      status: item.status,
      startedAt: item.startedAt,
      lastError: item.error || '',
    });
  }
  return result;
}

/**
 * 为单个应用启动长连接
 * @param {string} appId 飞书应用 appId
 * @param {string} appSecret 飞书应用 appSecret
 * @param {object} [options]
 * @param {object} [options.routerOptions] 透传给 handleFeishuMessageEvent 的参数(deps/sendReply等)
 * @returns {Promise<{ ok: boolean, status: string, error?: string }>}
 */
export async function startFeishuAppConnection(appId, appSecret, options = {}) {
  const aid = String(appId || '').trim();
  const secret = String(appSecret || '').trim();
  if (!aid || !secret) {
    return { ok: false, error: '缺少 appId 或 appSecret' };
  }

  // 若已连接或正在连接，避免重复建连
  const existing = activeConnections.get(aid);
  if (existing && (existing.status === 'connected' || existing.status === 'connecting')) {
    return { ok: true, status: existing.status };
  }

  const baseConfig = { appId: aid, appSecret: secret };

  try {
    // 连接记录先建，回调闭包引用它回写状态（回调只在网络事件后异步触发，时序安全）
    const connRecord = {
      appId: aid,
      wsClient: null,
      status: 'connecting',
      startedAt: new Date(),
      error: '',
    };

    // 只有当首个 WebSocket 握手真正成功时才算就绪：
    // SDK 的 start() 仅「发起连接」，不等握手返回，若在 start() 后直接置 connected 会得到假绿状态。
    const markConnected = (source) => {
      connRecord.status = 'connected';
      connRecord.error = '';
      connRecord.startedAt = new Date();
      FeishuApp.updateOne(
        { appId: aid },
        { $set: { lastConnectedAt: connRecord.startedAt, lastError: '', status: 'active' } },
      ).catch(() => {});
      console.log(`[feishuWs] ✅ 长连接就绪 appId=${aid}（触发源 ${source}）`);
    };

    const isMock = !!mockWsClientFactory;
    let wsClient;
    if (isMock) {
      wsClient = mockWsClientFactory(baseConfig);
    } else {
      wsClient = new Lark.WSClient({
        ...baseConfig,
        loggerLevel: Lark.LoggerLevel.warn,
        // SDK 原生生命周期钩子：把断线/重连状态暴露给 admin 页面与 DB 排障
        onReady: () => markConnected('onReady'),
        onError: (err) => {
          connRecord.status = 'error';
          connRecord.error = err?.message || '连接失败';
          FeishuApp.updateOne(
            { appId: aid },
            { $set: { lastError: connRecord.error } },
          ).catch(() => {});
          console.error(`[feishuWs] ❌ 长连接错误 appId=${aid}:`, connRecord.error);
        },
        onReconnecting: () => {
          connRecord.status = 'reconnecting';
          console.warn(`[feishuWs] 🔌 长连接中断，正在重连 appId=${aid}`);
        },
        onReconnected: () => markConnected('onReconnected'),
      });
    }
    connRecord.wsClient = wsClient;
    activeConnections.set(aid, connRecord);

    const eventDispatcher = new Lark.EventDispatcher({}).register({
      'im.message.receive_v1': async (data) => {
        try {
          // 入站可观测性：任何真实到达的事件都先落一行日志，
          // 用于区分「飞书未投递」（无此行）与「投递但被过滤/处理失败」（有此行）
          const msg = data?.message || {};
          console.log(
            `[feishuWs] 📥 收到消息事件 appId=${aid} chat_type=${msg.chat_type} msg_type=${msg.message_type} sender_type=${data?.sender?.sender_type}`,
          );
          // 幂等护栏：飞书在 ACK 超时/网络抖动时会重投递同一 message_id
          const msgId = msg.message_id;
          if (msgId && !shouldProcessMessage(`feishu:${aid}:${msgId}`)) {
            console.log(`[feishuWs] 重复消息已丢弃 appId=${aid} message_id=${msgId}`);
            return;
          }
          const { deps: routerDeps, ...restRouterOptions } = options.routerOptions || {};
          // 业务依赖全集打底，调用方注入（测试 mock）优先覆盖——生产链路零配置即拥有全部指令能力
          await handleFeishuMessageEvent(aid, data, {
            ...restRouterOptions,
            deps: { ...(await getFeishuBusinessDeps()), ...routerDeps },
          });
        } catch (err) {
          console.error(`[feishuWs] 处理事件异常(appId=${aid}):`, err);
        }
      },
      // 用户打开与机器人的单聊对话框：机器人主动先发欢迎引导（不再等用户先说话）。
      // p2p_chat_create = 会话首次创建（无需额外权限，飞书官方推荐新用户引导用）；
      // bot_p2p_chat_entered_v1 = 每次进入会话（需 im:chat.access_event.bot_p2p_chat:read，
      // 对「收到欢迎但未回复」的用户重入会话时再推一次；幂等与老用户屏蔽在 handler 内）。
      'p2p_chat_create': async (data) => {
        try {
          console.log(`[feishuWs] 📥 收到会话首次创建事件(p2p_chat_create) appId=${aid}`);
          const { deps: routerDeps, ...restRouterOptions } = options.routerOptions || {};
          await handleFeishuChatAccessEvent(aid, data, {
            ...restRouterOptions,
            deps: { ...(await getFeishuBusinessDeps()), ...routerDeps },
          });
        } catch (err) {
          console.error(`[feishuWs] 处理会话访问事件异常(appId=${aid}):`, err);
        }
      },
      'im.chat.access_event.bot_p2p_chat_entered_v1': async (data) => {
        try {
          const { deps: routerDeps, ...restRouterOptions } = options.routerOptions || {};
          await handleFeishuChatAccessEvent(aid, data, {
            ...restRouterOptions,
            deps: { ...(await getFeishuBusinessDeps()), ...routerDeps },
          });
        } catch (err) {
          console.error(`[feishuWs] 处理会话访问事件异常(appId=${aid}):`, err);
        }
      },
      // 机器人自定义菜单点击（2026-10-28）：菜单项类型选「推送事件」时触发。
      // event_key 直接填指令文本（如「登录」「概览」），服务端复用单聊链路处理后推回私聊——
      // 这样点菜单「🔑 网页版」即可拿到动态免密链接（固定入口）。订阅无需额外权限。
      'application.bot.menu_v6': async (data) => {
        try {
          const _ev = data?.event || data || {};
          console.log(`[feishuWs] 📥 收到菜单事件 appId=${aid} event_key=${_ev?.event_key || ''} open_id=${_ev?.operator?.operator_id?.open_id || ''}`);
          const { deps: routerDeps, ...restRouterOptions } = options.routerOptions || {};
          await handleFeishuBotMenuEvent(aid, data, {
            ...restRouterOptions,
            deps: { ...(await getFeishuBusinessDeps()), ...routerDeps },
          });
        } catch (err) {
          console.error(`[feishuWs] 处理菜单事件异常(appId=${aid}):`, err);
        }
      },
      // 卡片按钮点击（2026-11-04 优化 3）：帮助等回执的快捷按钮触发 card.action.trigger。
      // value.command 即指令文本，合成单聊消息复用既有链路（与菜单事件同构）。
      'card.action.trigger': async (data) => {
        try {
          const _ev = data?.event || data || {};
          console.log(`[feishuWs] 📥 收到卡片按钮事件 appId=${aid} command=${_ev?.action?.value?.command || ''} open_id=${_ev?.operator?.operator_id?.open_id || ''}`);
          const { deps: routerDeps, ...restRouterOptions } = options.routerOptions || {};
          await handleFeishuCardActionEvent(aid, data, {
            ...restRouterOptions,
            deps: { ...(await getFeishuBusinessDeps()), ...routerDeps },
          });
        } catch (err) {
          console.error(`[feishuWs] 处理卡片按钮事件异常(appId=${aid}):`, err);
        }
      },
    });

    // 启动长连接。
    // 桩客户端没有 onReady 回调，按 start 成功即视为就绪（保持既有测试语义）；
    // 真实 SDK 则等 onReady 握手成功后才置 connected，避免假绿。
    await wsClient.start({ eventDispatcher });
    if (isMock) markConnected('mock');

    return { ok: true, status: connRecord.status };
  } catch (err) {
    const errorMsg = err.message || '未知连接错误';
    activeConnections.set(aid, {
      appId: aid,
      status: 'error',
      startedAt: null,
      error: errorMsg,
    });
    FeishuApp.updateOne(
      { appId: aid },
      { $set: { lastError: errorMsg } },
    ).catch(() => {});
    return { ok: false, error: errorMsg };
  }
}

/**
 * 停止单个应用的长连接
 */
export async function stopFeishuAppConnection(appId) {
  const aid = String(appId || '').trim();
  const conn = activeConnections.get(aid);
  if (!conn) return { ok: true, status: 'idle' };

  try {
    // SDK 的 close() 是同步方法（返回 void），无需 await
    if (conn.wsClient && typeof conn.wsClient.close === 'function') {
      conn.wsClient.close();
    }
  } catch (err) {
    console.warn(`[feishuWs] 关闭连接异常(appId=${aid}):`, err.message);
  } finally {
    activeConnections.delete(aid);
  }

  return { ok: true, status: 'closed' };
}

/**
 * 同步数据库中所有处于 active 态的自建应用并自动拉起长连接
 * （通常在 backend 服务启动时调用）
 */
export async function syncFeishuConnectionsFromDb() {
  try {
    const apps = await FeishuApp.find({ status: 'active' }).select('+appSecret').lean();
    const results = [];
    for (const app of apps) {
      if (app.appId && app.appSecret) {
        const r = await startFeishuAppConnection(app.appId, app.appSecret);
        results.push({ appId: app.appId, ok: r.ok });
      }
    }
    return results;
  } catch (err) {
    console.error('[feishuWs] 从数据库同步应用长连接异常:', err.message);
    return [];
  }
}

/**
 * 停止全部活跃的长连接（优雅退出）
 */
export async function stopAllFeishuConnections() {
  const appIds = Array.from(activeConnections.keys());
  for (const aid of appIds) {
    await stopFeishuAppConnection(aid);
  }
}
