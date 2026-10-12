// test/adminCtripRoutes.test.mjs — 管理后台「携程登录」路由（T1 形态 A）
// 策略：createAdminCtripRouter 全依赖注入（runLoginFlow/probeLoginState/sendImage/私聊目标解析/配置存取全 fake），
//      测试零 mongo 依赖、零浏览器进程，纯行为验证。
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

import { createAdminCtripRouter, LOGIN_TIMEOUT_MS } from '../src/routes/admin/ctrip.mjs';
import adminRootRoutes from '../src/routes/admin.mjs';

// 私聊推送目标假体（AibotIdentity active → botId + wecomUserid）
const TARGET = { identityId: 'i1', userId: 'u1', botId: 'bot-raw-1', wecomUserid: 'WangMingLe', label: '' };

function collectRoutePaths(router) {
  return (router?.stack || [])
    .filter((layer) => layer?.route?.path)
    .map((layer) => layer.route.path);
}

// 简单 HTTP 测试脚手架（权限层由 admin.mjs 提供，这里用打桩 user）
function buildApp({ deps = {}, role = 'admin' } = {}) {
  const router = createAdminCtripRouter({
    deps: {
      // 测试默认不真实探测磁盘 profile 目录
      profileExists: () => false,
      ...deps,
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { _id: 'u1', role };
    next();
  });
  app.use(router);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, () => {
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${server.address().port}`,
      });
    });
  });
}

async function api(baseUrl, method, path, { body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, body: json };
}

const tick = () => new Promise((r) => setImmediate(r));

describe('admin ctrip login routes', () => {
  it('exposes ctrip admin routes from a dedicated subrouter', () => {
    const paths = collectRoutePaths(createAdminCtripRouter());
    assert.ok(paths.includes('/ctrip/options'));
    assert.ok(paths.includes('/ctrip/login'));
    assert.ok(paths.includes('/ctrip/status'));
    assert.ok(paths.includes('/ctrip/probe'));
  });

  it('is mounted under the admin root router (inherits authenticate + requireAdmin)', () => {
    const anyLayer = (adminRootRoutes.stack || []).find((layer) => {
      const handle = layer.handle;
      return handle && Array.isArray(handle.stack) && collectRoutePaths(handle).includes('/ctrip/options');
    });
    assert.ok(anyLayer, 'admin root router 应挂载 ctrip 子路由');
  });

  describe('GET /ctrip/options', () => {
    let fx;
    before(async () => {
      fx = await buildApp({
        deps: {
          profileExists: () => true,
          findPushTargets: async () => [
            {
              identityId: 'i1',
              userId: 'u1',
              username: '张三',
              botIdMasked: 'aibX****msK6',
              wecomUserid: 'WangMingLe',
              label: '',
            },
          ],
          getStoredPushUserId: async () => '',
        },
      });
    });
    after(() => fx?.server?.close());

    it('returns profile existence, private-chat push targets and idle task', async () => {
      const { status, body } = await api(fx.baseUrl, 'GET', '/ctrip/options');
      assert.equal(status, 200);
      assert.equal(body.profileExists, true);
      assert.equal(body.pushConfigured, true);
      assert.equal(body.storedPushUserId, '');
      assert.equal(body.pushTargets.length, 1);
      assert.equal(body.pushTargets[0].username, '张三');
      assert.equal(body.pushTargets[0].wecomUserid, 'WangMingLe');
      assert.match(body.pushTargets[0].botIdMasked, /^\S{4}\*{4}\S{4}$/);
      assert.equal(body.task.state, 'idle');
    });
  });

  describe('POST /ctrip/login', () => {
    it('rejects when the push target has no active private-chat identity', async () => {
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => '',
          resolvePushTarget: async () => null,
          runLoginFlow: async () => ({ ok: true }),
        },
      });
      try {
        const { status, body } = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(status, 400);
        assert.match(body.error, /推送目标不可用/);
      } finally {
        fx.server.close();
      }
    });

    it('uses explicit pushUserId, persists it, and starts the flow asynchronously', async () => {
      let storedUserId = '';
      let flowDeps = null;
      let flowResolve = null;
      let imagesSent = 0;
      let markdownSent = 0;
      const explicit = { identityId: 'i9', userId: 'u9', botId: 'bot-raw-9', wecomUserid: 'WangMingLe', label: '' };
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => '',
          setStoredPushUserId: async (uid) => {
            storedUserId = uid;
          },
          resolvePushTarget: async (uid) => (uid === 'u9' ? explicit : null),
          sendImage: async (pushTarget, buffer) => {
            assert.equal(pushTarget.botId, 'bot-raw-9');
            assert.equal(pushTarget.wecomUserid, 'WangMingLe');
            assert.deepEqual([...buffer], [1, 2, 3]);
            imagesSent += 1;
            return { success: true };
          },
          sendMarkdown: async (pushTarget) => {
            assert.equal(pushTarget.botId, 'bot-raw-9');
            markdownSent += 1;
            return { success: true };
          },
          runLoginFlow: async (opts) => {
            flowDeps = opts;
            return new Promise((r) => {
              flowResolve = r;
            });
          },
        },
      });
      try {
        // 1. 显式 pushUserId → 立即 202 + running
        const res = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: { pushUserId: 'u9' } });
        assert.equal(res.status, 202);
        assert.equal(res.body.task.state, 'running');
        assert.equal(storedUserId, 'u9', '显式 pushUserId 应写回 SystemConfig');

        // 2. 流程收到 headless + 私聊推送通道，推送通道可用
        assert.equal(flowDeps.headless, true);
        const sent = await flowDeps.deps.sendImage(Buffer.from([1, 2, 3]), { caption: '提示' });
        assert.equal(imagesSent, 1);
        assert.equal(markdownSent, 1, '推图成功后应补发过期提示 markdown');
        assert.equal(sent.success, true);

        // 3. 状态轮询 running → resolve → ok
        const running = await api(fx.baseUrl, 'GET', '/ctrip/status');
        assert.equal(running.body.task.state, 'running');
        flowResolve({ ok: true, reason: '', durationMs: 12345 });
        await tick();
        await tick();
        const done = await api(fx.baseUrl, 'GET', '/ctrip/status');
        assert.equal(done.body.task.state, 'ok');
        assert.equal(done.body.task.durationMs, 12345);
        assert.equal(done.body.profileExists, false);
      } finally {
        fx.server.close();
      }
    });

    it('fails the flow when the private-chat image channel is not wired', async () => {
      let flowDeps = null;
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          runLoginFlow: async (opts) => {
            flowDeps = opts;
            return { ok: false, reason: '未接线', durationMs: 1 };
          },
        },
      });
      try {
        const res = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(res.status, 202);
        const sent = await flowDeps.deps.sendImage(Buffer.from([1]), {});
        assert.equal(sent.success, false);
        assert.match(sent.error, /未接线/);
      } finally {
        fx.server.close();
      }
    });

    it('rejects concurrent start with 409 while a flow is running', async () => {
      let resolveFlow = null;
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          runLoginFlow: async () => new Promise((r) => {
            resolveFlow = r;
          }),
        },
      });
      try {
        const first = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(first.status, 202);
        const second = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(second.status, 409);
        assert.match(second.body.error, /进行中/);
        resolveFlow({ ok: false, reason: 'x', durationMs: 1 });
        await tick();
      } finally {
        fx.server.close();
      }
    });

    it('T7：全局登录锁被他人流程占用（如用户自助绑定）→ 409，不启动流程', async () => {
      let flowRan = false;
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          acquireLock: () => null, // 全局锁被占（admin/用户/队列三入口共用）
          getLock: () => ({ userId: 'u2', kind: 'user_bind', at: 1 }),
          runLoginFlow: async () => {
            flowRan = true;
            return { ok: true, profileDir: '/p', durationMs: 1 };
          },
        },
      });
      try {
        const res = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(res.status, 409);
        assert.match(res.body.error, /user_bind/);
        assert.equal(flowRan, false, '锁被占时绝不启动登录流程（free 单 session）');
      } finally {
        fx.server.close();
      }
    });

    it('reports failure reason after flow completes with ok:false', async () => {
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          runLoginFlow: async () => ({ ok: false, reason: '等待扫码超时(420s)，请重跑登录流程', durationMs: 7 }),
        },
      });
      try {
        const start = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(start.status, 202);
        await tick();
        await tick();
        const status = await api(fx.baseUrl, 'GET', '/ctrip/status');
        assert.equal(status.body.task.state, 'failed');
        assert.match(status.body.task.reason, /等待扫码超时/);
      } finally {
        fx.server.close();
      }
    });

    it('falls back to stored pushUserId without rewriting config', async () => {
      let storedChanged = false;
      let flowRan = false;
      let resolvedUserId = null;
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u-stored',
          setStoredPushUserId: async () => {
            storedChanged = true;
          },
          resolvePushTarget: async (uid) => {
            resolvedUserId = uid;
            return { identityId: 'i2', userId: uid, botId: 'bot-x', wecomUserid: 'W', label: '' };
          },
          runLoginFlow: async () => {
            flowRan = true;
            return { ok: true };
          },
        },
      });
      try {
        const res = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(res.status, 202);
        await tick();
        assert.equal(flowRan, true);
        assert.equal(resolvedUserId, 'u-stored', '未显式指定时应解析已存配置目标');
        assert.equal(storedChanged, false, '非显式来源不应改写全局配置');
      } finally {
        fx.server.close();
      }
    });
  });

  describe('POST /ctrip/probe', () => {
    it('returns login-state probe result', async () => {
      const fx = await buildApp({
        deps: {
          probeLoginState: async () => ({ ok: true, state: 'logged_in', reason: '探测页无登录门禁，登录态有效' }),
        },
      });
      try {
        const { status, body } = await api(fx.baseUrl, 'POST', '/ctrip/probe');
        assert.equal(status, 200);
        assert.equal(body.state, 'logged_in');
      } finally {
        fx.server.close();
      }
    });

    it('returns 409 while a login flow is running', async () => {
      let resolveFlow = null;
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          runLoginFlow: async () => new Promise((r) => {
            resolveFlow = r;
          }),
        },
      });
      try {
        await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        const { status } = await api(fx.baseUrl, 'POST', '/ctrip/probe');
        assert.equal(status, 409);
        resolveFlow({ ok: false, reason: 'x', durationMs: 1 });
        await tick();
      } finally {
        fx.server.close();
      }
    });

    it('probes a specific user session when body.userId is set (T4 per-user)', async () => {
      let probeArg = null;
      const fx = await buildApp({
        deps: {
          probeLoginState: async (arg) => {
            probeArg = arg;
            return { ok: true, state: 'logged_in', reason: 'per-user 探测' };
          },
        },
      });
      try {
        const { status, body } = await api(fx.baseUrl, 'POST', '/ctrip/probe', { body: { userId: 'u9' } });
        assert.equal(status, 200);
        assert.equal(body.state, 'logged_in');
        assert.equal(probeArg?.userId, 'u9', '探测必须带 userId（per-user profile）');
      } finally {
        fx.server.close();
      }
    });
  });

  describe('T4 per-user login + 会话落库 + status 会话摘要', () => {
    it('login 带 userId 且成功后 markSessionStatus(active)', async () => {
      const marks = [];
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          markSessionStatus: async (uid, patch) => {
            marks.push({ uid, ...patch });
            return { userId: uid };
          },
          runLoginFlow: async (opts) => {
            // 登录流程必须收到 userId（写 per-user profile）+ sendText 成功反馈通道
            assert.equal(opts.userId, 'u1', 'runLoginFlow 必须带 userId');
            assert.equal(typeof opts.deps.sendText, 'function', '必须接线 sendText 成功反馈');
            return { ok: true, profileDir: '/data/ctrip-profiles/u1', durationMs: 9000, userId: 'u1' };
          },
        },
      });
      try {
        const res = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(res.status, 202);
        await tick();
        await tick();
        const activeMark = marks.find((m) => m.status === 'active');
        assert.ok(activeMark, '成功后必须 markSessionStatus active');
        assert.equal(activeMark.uid, 'u1');
        assert.equal(activeMark.profileDir, '/data/ctrip-profiles/u1');
      } finally {
        fx.server.close();
      }
    });

    it('login 失败 → markSessionStatus(expired)；sendText 成功反馈经 sendMarkdown 私聊送达', async () => {
      const marks = [];
      const markdowns = [];
      const fx = await buildApp({
        deps: {
          getStoredPushUserId: async () => 'u1',
          resolvePushTarget: async () => TARGET,
          markSessionStatus: async (uid, patch) => {
            marks.push({ uid, ...patch });
            return { userId: uid };
          },
          sendMarkdown: async (t, { content }) => {
            markdowns.push(content);
            return { success: true };
          },
          runLoginFlow: async (opts) => {
            // 模拟 lib 内部登录成功后触发 sendText 反馈（用户明确要求：扫码成功机器人要有反馈）
            await opts.deps.sendText('✅ 携程登录成功');
            return { ok: false, reason: '等待扫码超时(420s)', durationMs: 7, userId: 'u1' };
          },
        },
      });
      try {
        const res = await api(fx.baseUrl, 'POST', '/ctrip/login', { body: {} });
        assert.equal(res.status, 202);
        await tick();
        await tick();
        const expiredMark = marks.find((m) => m.status === 'expired');
        assert.ok(expiredMark, '失败后必须 markSessionStatus expired');
        assert.ok(markdowns.some((c) => /携程登录成功/.test(c)), '成功反馈必须经 sendMarkdown 私聊通道送达');
      } finally {
        fx.server.close();
      }
    });

    it('GET /ctrip/status 返回 sessions 会话摘要（T4 per-user 可视化）', async () => {
      const fx = await buildApp({
        deps: {
          listSessions: async () => [
            { userId: 'u1', username: 'alice', status: 'active', lastLoginAt: new Date(0), lastNotifyAt: null },
          ],
        },
      });
      try {
        const { status, body } = await api(fx.baseUrl, 'GET', '/ctrip/status');
        assert.equal(status, 200);
        assert.ok(Array.isArray(body.sessions), '必须返回 sessions 数组');
        assert.equal(body.sessions.length, 1);
        assert.equal(body.sessions[0].username, 'alice');
        assert.equal(body.sessions[0].status, 'active');
      } finally {
        fx.server.close();
      }
    });
  });
});

// admin.mjs 的导入链路即保证挂载；此处仅再确认 ctrip 子路由器可被 create 且无副作用实例化浏览器
describe('admin ctrip module shape', () => {
  it('exports factory and timeout constant', () => {
    assert.equal(typeof createAdminCtripRouter, 'function');
    assert.equal(typeof LOGIN_TIMEOUT_MS, 'number');
    assert.ok(LOGIN_TIMEOUT_MS >= 300_000, '登录窗口应不小于 5 分钟');
  });
});