import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  inferLoginStateFromCookies,
  detectLoginWall,
  captureQrCode,
  runCtripLoginFlow,
  checkCtripLoginState,
  notifyCtripLoginExpired,
  ensureProfileDir,
  CTRIP_PROFILE_DIR,
  CTRIP_LOGIN_URL,
} from '../src/lib/ctrip-session.mjs';

describe('ctrip-session 纯函数判定', () => {
  it('inferLoginStateFromCookies 用真实登录票据判定（cticket/login_uid）', () => {
    // 2026-10-28 实测真实 profile（data/ctrip-profile Cookies SQLite）：
    // 已登录=ltticket(HttpOnly+持久)/login_uid 存在；未登录=只有访客类 cookie。
    assert.equal(inferLoginStateFromCookies(['cticket', 'GUID']), true, 'cticket 是携程真正登录票据');
    assert.equal(inferLoginStateFromCookies(['login_uid']), true, 'login_uid 存在即已登录');
    assert.equal(inferLoginStateFromCookies(['login_type', 'login_uid']), true);

    // 旧关键字（sifr/usersite2009/MKT_Popup_Showed）实测在真实 profile 中不存在，
    // 保留会误判——严禁再用它们作为登录信号。
    assert.equal(inferLoginStateFromCookies(['MKT_Popup_Showed']), false, '营销弹窗 cookie 不等于登录');
    assert.equal(inferLoginStateFromCookies(['usersite2009']), false);
    assert.equal(inferLoginStateFromCookies(['sifr']), false);

    // 真实未登录 profile 的 cookie 集合（实测 LP 的 profile）
    const visitorCookies = ['GUID', 'UBT_VID', '_RDG', '_RF1', '_RGUID', '_RSG', '_bfa', '_pd', 'w_lid'];
    assert.equal(inferLoginStateFromCookies(visitorCookies), false, '访客 cookie 集合不得判为已登录');

    assert.equal(inferLoginStateFromCookies(['x', 'y']), false);
    assert.equal(inferLoginStateFromCookies([]), false);
  });

  it('detectLoginWall 三态判定', () => {
    assert.equal(detectLoginWall({ buttonText: '登录看低价', isHidePrice: true }), 'login_wall');
    assert.equal(detectLoginWall({ buttonText: '登录后查看' }), 'login_wall');
    assert.equal(detectLoginWall({ hasLoginButton: true }), 'login_wall');
    assert.equal(detectLoginWall({ isHidePrice: true }), 'login_wall');
    assert.equal(detectLoginWall({ isHidePrice: false }), 'logged_in');
    assert.equal(detectLoginWall({ buttonText: '立即预订' }), 'unknown');
    assert.equal(detectLoginWall({}), 'unknown');
  });
});

describe('ctrip-session 二维码截取', () => {
  it('命中精确选择器时返回元素截图', async () => {
    let usedSelector = '';
    const page = {
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode img' ? 1 : 0),
          screenshot: async () => Buffer.from('el-shot'),
        }),
      }),
    };
    const res = await captureQrCode(page, { screenshot: async () => Buffer.from('full') });
    assert.equal(res.ok, true);
    assert.equal(res.selector, '.qrcode img');
    assert.equal(res.buffer.toString(), 'el-shot');
  });

  it('命中 canvas 选择器（携程登录页真实结构：.qrcode-box canvas）', async () => {
    const page = {
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' ? 1 : 0),
          screenshot: async () => Buffer.from('canvas-shot'),
        }),
      }),
    };
    const res = await captureQrCode(page, { screenshot: async () => Buffer.from('full') });
    assert.equal(res.ok, true);
    assert.equal(res.selector, '.qrcode-box canvas');
    assert.equal(res.buffer.toString(), 'canvas-shot');
  });

  it('无二维码候选时自动点击「扫码登录」tab 再截取', async () => {
    let clicked = false;
    let usedSelector = '';
    const page = {
      getByText: (t) => ({
        count: async () => (t === '扫码登录' ? 1 : 0),
        first: () => ({ click: async () => { clicked = true; } }),
      }),
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' && clicked ? 1 : 0),
          screenshot: async () => Buffer.from('after-tab'),
        }),
      }),
    };
    const res = await captureQrCode(page, {
      screenshot: async () => Buffer.from('full-page'),
      sleep: async () => {},
    });
    assert.equal(clicked, true, '应自动点击扫码登录 tab');
    assert.equal(res.selector, '.qrcode-box canvas');
    assert.equal(res.buffer.toString(), 'after-tab');
  });

  it('无精确元素时整页截图兜底并标记 fallback', async () => {
    const page = { locator: () => ({ first: () => ({ count: async () => 0 }) }) };
    const res = await captureQrCode(page, { screenshot: async () => Buffer.from('full-page') });
    assert.equal(res.ok, true);
    assert.equal(res.selector, 'full_page');
    assert.equal(res.fallback, true);
    assert.equal(res.buffer.toString(), 'full-page');
  });

  it('canvas 未绘制（非透明像素不足）时不截图，轮询至有像素才截', async () => {
    // 第一次 evaluate：canvas 存在但 pixel 校验失败（仍在渲染）→ 不应截图；
    // 第二次：绘制完成 → 元素截图
    let evals = 0;
    const page = {
      getByText: (t) => ({
        count: async () => (t === '扫码登录' ? 1 : 0),
        first: () => ({ click: async () => {} }),
      }),
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' ? 1 : 0),
          screenshot: async () => Buffer.from('drawn-canvas'),
        }),
      }),
      evaluate: async () => {
        evals += 1;
        return { drawable: evals >= 2, nonTransparent: evals >= 2 ? 25600 : 0 };
      },
    };
    const res = await captureQrCode(page, {
      screenshot: async () => Buffer.from('full-page'),
      sleep: async () => {},            // 轮询间隔立即返回，避免单测等待
      pollMs: 1000,
      pollIntervalMs: 5,
    });
    assert.equal(res.ok, true);
    assert.equal(res.selector, '.qrcode-box canvas');
    assert.equal(res.buffer.toString(), 'drawn-canvas');
    assert.equal(evals >= 2, true, '应至少校验两次（首轮未绘制，次轮才绘制）');
  });

  it('canvas 一直未绘制 → 整页兜底且 fallback=true', async () => {
    const page = {
      getByText: (t) => ({
        count: async () => (t === '扫码登录' ? 1 : 0),
        first: () => ({ click: async () => {} }),
      }),
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' ? 1 : 0),
          screenshot: async () => Buffer.from('x'),
        }),
      }),
      evaluate: async () => ({ drawable: false, nonTransparent: 0 }),
    };
    const res = await captureQrCode(page, {
      screenshot: async () => Buffer.from('full-page'),
      sleep: async () => {},
      pollMs: 30,
      pollIntervalMs: 5,
    });
    assert.equal(res.ok, true);
    assert.equal(res.selector, 'full_page');
    assert.equal(res.fallback, true);
    assert.equal(res.buffer.toString(), 'full-page');
  });

  it('整页兜底在登录流程中重试耗尽后报错，不推空白图', async () => {
    const fakePage = {
      goto: async () => {},
      locator: () => ({ first: () => ({ count: async () => 0 }) }),
      screenshot: async () => Buffer.from('blank-fallback'),
      context: () => ({ cookies: async () => [] }),
    };
    const res = await runCtripLoginFlow({
      timeoutMs: 1000,
      deps: {
        launchPersistentContext: async () => ({
          pages: () => [fakePage],
          newPage: async () => fakePage,
          cookies: async () => [],
          close: async () => {},
        }),
        sendImage: async () => {
          assert.fail('空白图中不应调用 sendImage');
        },
        sleep: async () => {},
        now: () => 0,
      },
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /二维码未在页面渲染|二维码获取失败/);
  });

  it('截图抛异常时返回 error 不抛出', async () => {
    const page = { locator: () => ({ first: () => ({ count: async () => 0 }) }) };
    const res = await captureQrCode(page, {
      screenshot: async () => {
        throw new Error('boom');
      },
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /boom/);
  });

  it('登录页 HTTP 404 直接失败，不把错误页当二维码推送', async () => {
    const res = await runCtripLoginFlow({
      deps: {
        launchPersistentContext: async () => ({
          pages: () => [{
            goto: async () => ({ status: () => 404 }),
          }],
          newPage: async () => {},
          cookies: async () => [],
          close: async () => {},
        }),
        sendImage: async () => ({ success: true }),
        sleep: async () => {},
      },
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /404/);
  });
});

describe('ctrip-session 登录流程（注入 fake 浏览器）', () => {
  beforeEach(() => ensureProfileDir());

  function makeFakeContext({ cookieNames = [] } = {}) {
    const fakePage = {
      goto: async () => {},
      // 模拟携程登录页真实结构：.qrcode-box 内有 canvas（元素截图路径；无 evaluate → 跳过像素校验）
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' ? 1 : 0),
          screenshot: async () => Buffer.from('qr-code-img'),
        }),
      }),
      screenshot: async () => Buffer.from('qr-code-img'),
      context: () => ({
        cookies: async () => cookieNames.map((name) => ({ name })),
      }),
    };
    return {
      pages: () => [fakePage],
      newPage: async () => fakePage,
      cookies: async () => cookieNames.map((name) => ({ name })),
      close: async () => {},
    };
  }

  it('发送二维码后检测到票据 cookie → 登录成功', async () => {
    let sentImage = null;
    const res = await runCtripLoginFlow({
      headless: true,
      deps: {
        launchPersistentContext: async () => makeFakeContext({ cookieNames: ['cticket'] }),
        sendImage: async (buf, opts) => {
          sentImage = { buf, opts };
          return { success: true };
        },
        sleep: async () => {},
        now: () => 1000,
      },
    });
    assert.equal(res.ok, true);
    assert.equal(sentImage.buf.toString(), 'qr-code-img');
    assert.equal(res.profileDir, CTRIP_PROFILE_DIR);
  });

  it('T7 二维码自动刷新：110s 后 canvas 重绘 → 重推新码；扫码后登录成功', async () => {
    const sent = [];
    let shotCalls = 0;
    let t = 0;
    // 首次截取 'qr-v1'；后续重截返回重绘后的 'qr-v2'（内容变化 → 触发重推）
    const fakePage = {
      goto: async () => {},
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' ? 1 : 0),
          screenshot: async () => Buffer.from(shotCalls++ === 0 ? 'qr-v1' : 'qr-v2'),
        }),
      }),
      screenshot: async () => Buffer.from('qr-v2'),
      // 第二张码推出后（用户已拿到活码）才出现票据 cookie → 模拟扫码
      context: () => ({
        cookies: async () => (sent.length >= 2 ? [{ name: 'cticket' }] : []),
      }),
    };
    const res = await runCtripLoginFlow({
      timeoutMs: 400_000,
      deps: {
        launchPersistentContext: async () => ({
          pages: () => [fakePage],
          newPage: async () => fakePage,
          cookies: async () => [],
          close: async () => {},
        }),
        sendImage: async (buf, opts) => {
          sent.push({ buf: buf.toString(), caption: opts?.caption || '' });
          return { success: true };
        },
        sleep: async () => {},
        now: () => (t += 30_000), // 每次读表推 30s，几轮内跨过 110s 重推间隔
      },
    });
    assert.equal(res.ok, true, `应登录成功: ${res.reason}`);
    assert.equal(sent.length, 2, '变化后重推一次新码');
    assert.equal(sent[0].buf, 'qr-v1');
    assert.equal(sent[1].buf, 'qr-v2');
    assert.match(sent[1].caption, /自动更新/, '重推文案标注已更新');
  });

  it('T7 二维码自动刷新：canvas 未重绘（内容不变）不重复推，超时失败', async () => {
    const sent = [];
    let t = 0;
    const fakePage = {
      goto: async () => {},
      locator: (sel) => ({
        first: () => ({
          count: async () => (sel === '.qrcode-box canvas' ? 1 : 0),
          screenshot: async () => Buffer.from('qr-static'), // 始终同一张
        }),
      }),
      screenshot: async () => Buffer.from('qr-static'),
      context: () => ({ cookies: async () => [] }),
    };
    const res = await runCtripLoginFlow({
      timeoutMs: 400_000,
      deps: {
        launchPersistentContext: async () => ({
          pages: () => [fakePage],
          newPage: async () => fakePage,
          cookies: async () => [],
          close: async () => {},
        }),
        sendImage: async (buf, opts) => {
          sent.push({ buf: buf.toString(), caption: opts?.caption || '' });
          return { success: true };
        },
        sleep: async () => {},
        now: () => (t += 30_000),
      },
    });
    assert.equal(res.ok, false, '始终未扫码 → 超时失败');
    assert.match(res.reason, /超时/);
    assert.equal(sent.length, 1, '内容未变不重复推（同一张码不轰炸）');
    assert.equal(sent[0].buf, 'qr-static');
  });

  it('无 sendImage 通道时报错（二维码无法送达）', async () => {
    const res = await runCtripLoginFlow({
      deps: {
        launchPersistentContext: async () => makeFakeContext(),
        sleep: async () => {},
      },
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /sendImage|推送通道/);
  });

  it('二维码截取失败直接失败', async () => {
    const res = await runCtripLoginFlow({
      deps: {
        launchPersistentContext: async () => ({
          pages: () => [{
            goto: async () => {},
            locator: () => ({ first: () => ({ count: async () => 0 }) }),
            screenshot: async () => {
              throw new Error('no-qr');
            },
          }],
          newPage: async () => {},
          cookies: async () => [],
          close: async () => {},
        }),
        sendImage: async () => ({ success: true }),
        sleep: async () => {},
      },
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /no-qr|二维码/);
  });

  it('超时未登录 → 失败并提示重跑', async () => {
    // 受控时钟:每次读取递增 3000ms,模拟轮询推进;cookie 永远为空 → 必然超时
    let fakeNow = 0;
    const res = await runCtripLoginFlow({
      timeoutMs: 5000,
      deps: {
        launchPersistentContext: async () => makeFakeContext({ cookieNames: [] }),
        sendImage: async () => ({ success: true }),
        sleep: async () => {},
        now: () => (fakeNow += 3000),
      },
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /超时|重跑/);
  });
});

describe('ctrip-session 登录态探测', () => {
  it('探测页出现登录门禁 → login_wall', async () => {
    const res = await checkCtripLoginState({
      launchPersistentContext: async () => ({
        pages: () => [{
          goto: async () => {},
          waitForTimeout: async () => {},
          evaluate: async () => ({ buttonText: '登录看低价', hasLoginButton: true }),
        }],
        newPage: async () => {},
        close: async () => {},
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.state, 'login_wall');
  });

  it('探测页无门禁 → logged_in', async () => {
    const res = await checkCtripLoginState({
      launchPersistentContext: async () => ({
        pages: () => [{
          goto: async () => {},
          waitForTimeout: async () => {},
          evaluate: async () => ({ buttonText: '立即预订', hasLoginButton: false }),
        }],
        newPage: async () => {},
        close: async () => {},
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.state, 'logged_in');
  });

  it('浏览器抛异常 → error 不抛出', async () => {
    const res = await checkCtripLoginState({
      launchPersistentContext: async () => {
        throw new Error('launch-fail');
      },
    });
    assert.equal(res.ok, false);
    assert.equal(res.state, 'error');
  });
});

describe('ctrip-session 失效通知', () => {
  it('有 webhookKey + sendText 时发送引导文案', async () => {
    let content = null;
    const res = await notifyCtripLoginExpired({
      webhookKey: 'key-abc',
      sendText: async (_k, { content: c }) => {
        content = c;
        return { success: true };
      },
    });
    assert.equal(res.ok, true);
    assert.match(content, /携程登录态已失效/);
    // T4：失效后系统自动推新二维码到私聊（不再引导用户跑 CLI 命令）
    assert.match(content, /自动推送新的登录二维码|私聊/);
  });

  it('缺通道时不发送且 ok:false', async () => {
    const res = await notifyCtripLoginExpired({ webhookKey: '' });
    assert.equal(res.ok, false);
  });
});

// 防止未使用导入误报：CTRIP_LOGIN_URL 在运行时代码中用于 goto，此处保留断言
describe('ctrip-session 常量', () => {
  it('登录页常量指向携程 passport', () => {
    assert.match(CTRIP_LOGIN_URL, /passport\.ctrip\.com/);
  });
});
