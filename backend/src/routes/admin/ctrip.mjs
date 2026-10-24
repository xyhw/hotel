// src/routes/admin/ctrip.mjs — 管理后台「携程登录」一键入口（T1 形态 A）
// 能力：管理后台触发 runCtripLoginFlow（复用采集登录流程）→ 智能机器人私聊推二维码 → 用户扫码 → 登录态落盘。
// 说明：
//  - 挂载于 admin.mjs 的 authenticate + requireAdmin 之下（路径前缀 /api/admin/ctrip）。
//  - 登录任务为异步长任务（最长等待扫码 ~420s），POST 触发后立即返回，前端轮询 /ctrip/status。
//  - 同一 profile 同时只能由一个 CloakBrowser 进程使用 → 模块内闭包互斥锁，running 时再触发返回 409。
//  - 推送目标解析优先级：body.pushUserId（显式指定）→ SystemConfig 已存目标 → 发起人自己。
//    目标最终落在「AibotIdentity(active) 私聊身份」上：扫码二维码经智能机器人私聊送达用户，不发群。
//  - 安全边界：不代填账号密码、不绕过验证码；botId 一律 masked 展示，绝不回显明文。
import { Router } from 'express';
import fs from 'node:fs';

import SystemConfig from '../../models/SystemConfig.mjs';
import AibotIdentity from '../../models/AibotIdentity.mjs';
import AibotBot from '../../models/AibotBot.mjs';
import User from '../../models/User.mjs';
import { maskWecomBotKey } from '../../services/wecomBotService.mjs';
import { runCtripLoginFlow, CTRIP_PROFILE_DIR } from '../../lib/ctrip-session.mjs';
import { closeCtripBrowser } from '../../lib/ctrip-browser.mjs';
import {
  markCtripSessionStatus,
  acquireCtripLoginLock,
  getCtripLoginFlowLock,
  resolveCtripPushTarget,
} from '../../services/ctripSessionService.mjs';
import FeishuApp from '../../models/FeishuApp.mjs';

// 真机登录窗口（与 CLI --timeout 语义一致）：企微收到二维码 → 用户扫码 → profile 落盘
const LOGIN_TIMEOUT_MS = 420_000;

function profileDirExists(dir = CTRIP_PROFILE_DIR) {
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

// ---- 任务状态快照（绝不包含明文 webhookKey） ----
function taskSnapshot(task) {
  return {
    state: task.state,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
    reason: task.reason || '',
    durationMs: task.durationMs || 0,
  };
}

export function createAdminCtripRouter({ deps = {} } = {}) {
  const runLoginFlow = deps.runLoginFlow || runCtripLoginFlow;
  const probeLoginState = deps.probeLoginState || null;
  const sendImage = deps.sendImage; // 生产用「私聊图片推送实现」；测试注入 fake
  const sendMarkdown = deps.sendMarkdown;
  // T4：会话状态落库（成功 active / 失败 expired）；测试可注入 fake，生产默认 ctripSessionService
  const markSessionStatus = deps.markSessionStatus || markCtripSessionStatus;
  // T7：全局登录流程互斥（admin_login ↔ 队列 rebind ↔ 用户自助 bind/probe；CloakBrowser free 单 session）
  const acquireLoginLock = deps.acquireLock || acquireCtripLoginLock;
  const getLoginLock = deps.getLock || getCtripLoginFlowLock;
  const now = deps.now || Date.now;
  const getStoredPushUserId =
    deps.getStoredPushUserId ||
    (async () => {
      const row = await SystemConfig.findOne({ key: 'ctrip.pushUserId' }).lean();
      return row?.value || '';
    });
  const setStoredPushUserId =
    deps.setStoredPushUserId ||
    (async (userId) => {
      await SystemConfig.updateOne(
        { key: 'ctrip.pushUserId' },
        { $set: { value: String(userId) } },
        { upsert: true },
      );
    });
  const existsProfile = deps.profileExists || profileDirExists;
  // 私聊目标解析 DI 化：测试注入 fake 可完全脱离 mongo（生产默认查真实 AibotIdentity + AibotBot）
  // 2026-10-23 双平台：默认实现下沉到 ctripSessionService.resolveCtripPushTarget（飞书+企微），
  // 本路由只保留测试注入位；admin 发起的登录二维码同样可送达飞书用户。
  const resolvePushTarget = deps.resolvePushTarget || resolveCtripPushTarget;
  const findPushTargets =
    deps.findPushTargets ||
    (async () => {
      const ids = await AibotIdentity.find({ status: 'active' })
        .sort({ boundAt: -1 })
        .select('platform botRef wecomUserid label userId feishuAppRef feishuOpenId')
        .lean();
      const botByRef = new Map(
        (await AibotBot.find({}).select('_id botId').lean()).map((b) => [String(b._id), b.botId]),
      );
      const feishuAppByRef = new Map(
        (await FeishuApp.find({}).select('_id appId').lean()).map((a) => [String(a._id), a.appId]),
      );
      const userById = new Map(
        (await User.find({}).select('_id username').lean()).map((u) => [String(u._id), u.username]),
      );
      return ids
        .map((ident) => {
          // 飞书身份：掩码展示 appId，wecomUserid 字段复用为「openId 摘要」供后台辨认
          if (ident.platform === 'feishu') {
            const appId = feishuAppByRef.get(String(ident.feishuAppRef));
            if (!appId || !ident.feishuOpenId) return null;
            return {
              identityId: String(ident._id),
              userId: String(ident.userId),
              username: userById.get(String(ident.userId)) || String(ident.userId),
              platform: 'feishu',
              botIdMasked: maskWecomBotKey(appId),
              wecomUserid: `${String(ident.feishuOpenId).slice(0, 10)}***`,
              label: ident.label || '',
            };
          }
          const botId = botByRef.get(String(ident.botRef));
          return botId
            ? {
                identityId: String(ident._id),
                userId: String(ident.userId),
                username: userById.get(String(ident.userId)) || String(ident.userId),
                platform: 'wecom',
                botIdMasked: maskWecomBotKey(botId),
                wecomUserid: ident.wecomUserid || '',
                label: ident.label || '',
              }
            : null;
        })
        .filter(Boolean);
    });

  // 登录任务状态（单实例闭包；PM2 fork 单进程安全）
  const task = { state: 'idle', startedAt: null, finishedAt: null, reason: '', durationMs: 0 };

  const router = Router();

  // GET /api/admin/ctrip/options — 页面初始数据：profile 是否存在、可用私聊推送目标、当前任务状态
  router.get('/ctrip/options', async (_req, res, next) => {
    try {
      const targets = await findPushTargets();
      const storedUserId = await getStoredPushUserId();
      res.json({
        profileExists: existsProfile(),
        pushConfigured: Boolean(storedUserId) || targets.length > 0,
        storedPushUserId: storedUserId || '',
        pushTargets: targets,
        task: taskSnapshot(task),
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/ctrip/login — 触发携程登录：智能机器人私聊推二维码，等待用户扫码
  // body: { pushUserId?: string }（显式指定推送到的用户；缺省用已存配置，再无则推给发起人自己）
  router.post('/ctrip/login', async (req, res, next) => {
    try {
      if (task.state === 'running') {
        return res.status(409).json({ error: '已有登录流程进行中，请等待其完成后再试' });
      }

      // 1. 解析推送目标（优先级：显式 pushUserId → 已存配置 → 发起人自己）
      let pushUserId = String(req.body?.pushUserId || '').trim();
      if (!pushUserId) pushUserId = await getStoredPushUserId();
      if (!pushUserId) pushUserId = String(req.user._id || '');
      const pushTarget = pushUserId ? await resolvePushTarget(pushUserId) : null;
      if (!pushTarget) {
        return res.status(400).json({
          error: '推送目标不可用：该用户未绑定智能机器人私聊（无 active 身份），无法送达扫码二维码',
        });
      }
      // 记住本次目标，后续一键登录免再选
      if (req.body?.pushUserId && pushUserId) {
        await setStoredPushUserId(pushUserId);
      }

      // T7：全局登录流程互斥——与队列自动重绑/用户自助绑定互斥（单 session 许可证）
      const releaseLoginLock = acquireLoginLock({ userId: pushUserId, kind: 'admin_login' });
      if (!releaseLoginLock) {
        const held = getLoginLock();
        return res.status(409).json({
          error: `另一个携程登录/检测流程进行中（${held?.kind || 'login'}），请稍后再试`,
        });
      }

      // 释放常驻采集浏览器实例与 profile 目录锁，避免与登录流程打架
      await closeCtripBrowser();

      // 2. 异步启动登录流程（不阻塞响应）
      // T4 per-user：登录写入 pushUserId 自己的 profile（data/ctrip-profiles/{uid}）。
      // 采集原则（用户明确）：哪个用户登录，就用哪个用户的 cookie 采集 TA 绑定的酒店。
      task.state = 'running';
      task.startedAt = now();
      task.finishedAt = null;
      task.reason = '';
      task.durationMs = 0;
      task.userId = pushUserId; // 本次登录归属用户（观测/前端展示）

      runLoginFlow({
        userId: pushUserId,
        headless: true,
        timeoutMs: LOGIN_TIMEOUT_MS,
        deps: {
          sendImage: async (buffer, opts = {}) => {
            if (!sendImage) return { success: false, error: '私聊图片推送通道未接线' };
            const sent = await sendImage(pushTarget, buffer);
            if (sent?.success && sendMarkdown) {
              await sendMarkdown(pushTarget, {
                content: `${opts.caption || '携程登录二维码'}\n> 7 分钟内未扫码二维码会过期；过期请到管理后台重新发起登录。`,
              });
            }
            return sent;
          },
          // T4（用户明确要求）：扫码成功后机器人立即反馈「✅ 携程登录成功」
          sendText: async (content) => {
            if (!sendMarkdown) return { success: false, error: '私聊文本推送通道未接线' };
            return sendMarkdown(pushTarget, { content });
          },
        },
      })
        .then(async (result) => {
          task.state = result.ok ? 'ok' : 'failed';
          task.reason = result.reason || '';
          task.durationMs = result.durationMs || 0;
          task.finishedAt = now();
          releaseLoginLock(); // 先释放锁：登录流程本身已结束，不等的库操作（避免拖住下一个流程）
          // T4：会话状态落库（登录态生命周期权威记录；失败不阻断任务态回传）
          try {
            if (result.ok) {
              await markSessionStatus(pushUserId, {
                status: 'active',
                profileDir: result.profileDir || '',
                patch: { lastLoginAt: new Date(), lastLoginDurationMs: Number(result.durationMs) || 0 },
              });
            } else {
              await markSessionStatus(pushUserId, {
                status: 'expired',
                patch: { lastLoginWallAt: new Date() },
              });
            }
          } catch {}
        })
        .catch(async (err) => {
          task.state = 'failed';
          task.reason = `登录流程异常: ${err.message || err}`;
          task.finishedAt = now();
          releaseLoginLock();
          try {
            await markSessionStatus(pushUserId, { status: 'expired', patch: { lastLoginWallAt: new Date() } });
          } catch {}
        });

      res.status(202).json({ ok: true, task: taskSnapshot(task) });
    } catch (err) {
      // 启动失败时复位任务态，避免永久卡 running
      task.state = 'failed';
      task.reason = err.message || String(err);
      task.finishedAt = now();
      next(err);
    }
  });

  // GET /api/admin/ctrip/status — 前端轮询任务状态（T4：附会话摘要，后台直观看到谁的登录态、啥状态）
  router.get('/ctrip/status', async (_req, res, next) => {
    try {
      const listSessions = deps.listSessions || null;
      const sessions = listSessions
        ? await listSessions()
        : await (async () => {
            // 生产默认：拉取会话记录（含用户名，不回显 botId 等敏感字段）；失败不阻断轮询
            try {
              const CtripSession = (await import('../../models/CtripSession.mjs')).default;
              const rows = await CtripSession.find({}).sort({ updatedAt: -1 }).limit(20).lean();
              const userById = new Map(
                (await User.find({}).select('_id username').lean()).map((u) => [String(u._id), u.username]),
              );
              return rows.map((r) => ({
                userId: String(r.userId),
                username: userById.get(String(r.userId)) || String(r.userId),
                status: r.status,
                lastLoginAt: r.lastLoginAt,
                lastNotifyAt: r.lastNotifyAt,
                // P1-e 真实校验：采集实际探得的结果与时间（status=active 是扫码乐观值）
                lastVerifiedAt: r.lastVerifiedAt || null,
                lastVerifiedResult: r.lastVerifiedResult || '',
              }));
            } catch {
              return [];
            }
          })();
      res.json({
        profileExists: existsProfile(),
        task: taskSnapshot(task),
        sessions,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/ctrip/probe — 查询当前登录态状态（响应式架构：纯读数据库权威状态，不再开启无头浏览器）
  router.post('/ctrip/probe', async (req, res, next) => {
    try {
      if (task.state === 'running') {
        return res.status(409).json({ error: '登录流程进行中，请等待完成后再检测' });
      }
      const probeUserId = String(req.body?.userId || '').trim();

      // 测试环境支持 DI 注入 probeLoginState
      if (typeof probeLoginState === 'function') {
        const result = await probeLoginState(probeUserId ? { userId: probeUserId } : {});
        return res.json({ ok: result.ok, state: result.state || 'error', reason: result.reason || '' });
      }

      const CtripSession = (await import('../../models/CtripSession.mjs')).default;
      const query = probeUserId ? { userId: probeUserId } : {};
      const row = await CtripSession.findOne(query).sort({ updatedAt: -1 }).lean().catch(() => null);
      const status = row?.status || (existsProfile() ? 'active' : 'unbound');
      const isOk = status === 'active';
      let reason = '未绑定';
      if (isOk) {
        reason = '登录态有效';
      } else if (status === 'expired') {
        reason = '登录态已失效，需重新扫码';
      }
      let state = status;
      if (isOk) {
        state = 'logged_in';
      } else if (status === 'expired') {
        state = 'login_wall';
      }
      res.json({
        ok: isOk,
        state,
        reason,
        // P1-e 真实校验时间：采集实际探得的结果与时间，替代乐观 active 的权威判定
        lastVerifiedAt: row?.lastVerifiedAt || null,
        lastVerifiedResult: row?.lastVerifiedResult || '',
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export { LOGIN_TIMEOUT_MS };
