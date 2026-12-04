// src/lib/ctrip-session.mjs
// 携程登录态生命周期管理（T1）：
//   - 持久化 profile：CloakBrowser userDataDir（cookie+localStorage+指纹数据全绑定，比裸 cookie 稳）
//   - 手动登录引导：启动浏览器 → 打开登录页 → 截二维码 → 企微推送 → 等待扫码 → 检测成功 → 保存
//   - 失效检测：打开酒店详情页探测「登录看低价」门禁
//   - 失效通知：企微推送重登引导（脚本不代填、不绕过验证码）
//
// 设计文档: docs/superpowers/specs/2026-10-08-ctrip-provider-design.md §6
// 安全边界: 登录必须由用户手动完成（扫码/账密），脚本只等待与检测。

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import crypto from 'node:crypto';
import config from './config.mjs';
import { ensureUsableTmpdir } from '../util/tmpdir.mjs';

// ---- 路径与常量 ----
// 单一配置源: src/lib/config.mjs 的 config.CTRIP
const c = config.CTRIP;
export const CTRIP_PROFILE_DIR = c.profileDir;
export const CTRIP_PROFILES_BASE_DIR = c.profilesBaseDir;
export const CTRIP_LOGIN_URL = c.loginUrl;
export const CTRIP_PROBE_HOTEL_URL = c.probeHotelUrl;
export const CTRIP_LOGIN_TIMEOUT_MS = c.loginTimeoutMs; // 默认等 5 分钟扫码

// NAS 网络栈修复（2026-10-10 调试脚本实锤）：CloakBrowser(Chromium) 默认启用 QUIC/HTTP3(UDP 443)+DoH，
// NAS 到携程 CDN 的 UDP/DoH 不可达 → 大批资源握手挂起（performance 记 status 0 且 requestfailed 不触发）
// → pcloginsdk 等核心 JS 加载失败 → 二维码 canvas 永不渲染（登录流程 10 次重试全空白兜底）。
// 禁用后强制 TCP + 系统 DNS，与 curl 同网络栈秒通。三处 launch（登录流程/launchCtripBrowser/probe）统一注入。
// ---- 反爬加固：指纹种子化（2026-10-28，业界共识 + CloakBrowser 原生能力）----
// 风控关联的是「账号 × 指纹 × Cookie」三元组；同账号指纹跨启动漂移是最大嫌疑信号。
// CloakBrowser README：Use a fixed fingerprint seed (--fingerprint=12345)
// for consistent device identity across sessions。
// 派生规则：sha256('ctrip-fp:<userId>') 前 4 字节；空 userId → 系统固定种子
//（保证系统 profile 指纹也跨启动恒定）。
export function fingerprintSeedForUser(userId) {
  const raw = String(userId ?? '').trim();
  const key = raw ? `ctrip-fp:${raw}` : 'ctrip-fp:system';
  return crypto.createHash('sha256').update(key).digest().readUInt32BE(0);
}

// 统一 launch args 构建器：指纹种子 + 网络修复 + 防后台节流（一处派生，全部 launch 点复用）。
// 注意：种子变更会使既有登录态被携程判定“同 Cookie 换设备”，上线时需重扫一次码（已与用户确认）。
export function buildLaunchArgs(userId = '') {
  return [
    `--fingerprint=${fingerprintSeedForUser(userId)}`,
    '--disable-quic',
    '--disable-features=DnsOverHttps,UseDnsHttpsSvcbAlpn,Http3',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ];
}

// 兼容导出：无用户上下文（系统 profile）的 args（既有测试/调用方仍可引用）
export const CLOAKBROWSER_FIX_ARGS = buildLaunchArgs('');

// 已登录时携程应出现的登录票据 cookie（2026-10-28 实测真实 profile 修正）：
// 旧关键字 sifr / usersite2009 / MKT_Popup_Showed 在真实 profile（data/ctrip-profile Cookies SQLite）
// 里一条都不存在，其中 MKT_Popup_Showed 只是「营销弹窗是否展示过」，保留会误判为已登录。
// 实测权威信号：cticket（HttpOnly+持久，携程真正登录票据，约 30 天）+ login_uid。
// 仍为宽松预判（供登录流程轮询用），最终判据靠页面门禁探测（detectLoginWall）。
const LOGIN_COOKIE_HINTS = ['cticket', 'login_uid'];

export function ensureProfileDir(dir = CTRIP_PROFILE_DIR) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

// per-user profile 目录（T4 采集原则：哪个用户登录，就用哪个用户的 cookie 采集 TA 绑定的酒店）
// userId 只允许安全字符（ObjectId hex/自定义 id），非法或空 → 返回 ''（调用方必须兑底处理）
export function ctripProfileDirForUser(userId) {
  const raw = String(userId ?? '').trim();
  if (!raw) return '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(raw)) return '';
  return join(CTRIP_PROFILES_BASE_DIR, raw);
}

// 解析本次登录流程应使用的 profile 目录：userId 有效 → per-user 目录；无 userId → 系统 profile（CLI/搜索/探测）
function resolveLoginProfileDir(userId) {
  if (!String(userId ?? '').trim()) return CTRIP_PROFILE_DIR;
  const dir = ctripProfileDirForUser(userId);
  return dir || CTRIP_PROFILE_DIR;
}

// 登录成功后的机器人反馈文案（用户明确要求：扫码成功后机器人必须有反馈）
export const CTRIP_LOGIN_SUCCESS_TEXT =
  '✅ 携程登录成功\n你名下绑定酒店的携程采集已解锁，下一轮调度自动恢复。';

// 二维码重推间隔（T7 自动刷新）：携程二维码有效期约 2~3 分钟，110s 重截对比一次；
// 到点重截，内容变化才重推（canvas 未重绘 = 老码仍有效，不轰炸）
export const CTRIP_QR_REPUSH_INTERVAL_MS = 110_000;

// ---- 纯函数判定 ----

// 基于 cookie 名集合推断是否可能已登录（宽松预判，供登录流程轮询用）
export function inferLoginStateFromCookies(cookieNames = []) {
  const names = cookieNames.map((c) => String(c || '').toLowerCase());
  if (!names.length) return false;
  return LOGIN_COOKIE_HINTS.some((hint) => names.some((n) => n.includes(hint.toLowerCase())));
}

// 从详情页门禁信息判定登录态：'logged_in' | 'login_wall' | 'unknown'
// detail: { buttonText, isHidePrice, hasLoginButton } —— hasLoginButton 由页面 DOM 探测传入
export function detectLoginWall({ buttonText = '', isHidePrice, hasLoginButton } = {}) {
  const text = String(buttonText || '');
  if (text.includes('登录看低价') || text.includes('登录后查看')) return 'login_wall';
  if (hasLoginButton === true) return 'login_wall';
  if (isHidePrice === true) return 'login_wall';
  if (isHidePrice === false) return 'logged_in';
  // DOM 探测显式确认无门禁按钮（hasLoginButton===false）→ 已登录
  if (hasLoginButton === false) return 'logged_in';
  return 'unknown';
}

// ---- 浏览器启动（CloakBrowser 持久化 profile） ----
// deps.launchPersistentContext 可注入（默认 import cloakbrowser）——测试不打真实浏览器
export async function launchCtripBrowser({ headless = true, userId = '', launchPersistentContext } = {}) {
  const dir = ensureProfileDir(resolveLoginProfileDir(userId));
  ensureUsableTmpdir();
  const launchFn =
    launchPersistentContext ||
    (await import('cloakbrowser')).launchPersistentContext;
  return launchFn({
    userDataDir: dir,
    headless,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1440, height: 900 },
    args: buildLaunchArgs(userId),
  });
}

// ---- 二维码截取 ----
// 携程登录页默认停在「账号密码登录」tab，二维码在「扫码登录」tab 的 .qrcode-box 内（canvas 元素）。
// 时序竞态（探针 v4 实测）：点击 tab 后 canvas 约需 1s+ 才完成绘制（网络慢时更久），
// 固定 sleep 不足会全选择器 miss → 整页兜底空白图（v1/v2 失败根因）。
// 方案：点击 tab 后轮询等待 canvas 出现 + 非空像素校验通过才截图；轮询超时才整页兜底。
// fake page 无 evaluate 时跳过非空校验直接截图（测试兼容）。
// 返回 { ok, buffer?, error?, selector, fallback? }（fallback=true 表示整页兜底，调用方应重试）
export async function captureQrCode(page, {
  screenshot = (...a) => page.screenshot?.(...a),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pollMs = QR_CANVAS_POLL_MS,
  pollIntervalMs = QR_CANVAS_POLL_INTERVAL_MS,
} = {}) {
  try {
    const hadCandidate = await firstQrSelector(page);
    let clickedTab = false;
    // 无候选时尝试切到「扫码登录」tab（幂等；fake page 无 getByText 时跳过）
    if (!hadCandidate && typeof page.getByText === 'function') {
      const tab = page.getByText('扫码登录');
      const tabCount = await tab.count().catch(() => 0);
      if (tabCount > 0) {
        try { await tab.first().click({ timeout: 3000 }); } catch { /* tab 点击失败不致命 */ }
        clickedTab = true;
      }
    }

    // 点击过 tab 或本就有候选 → 轮询等待 canvas 渲染完成（探针 v4 实测：点击后 1s+ 才绘制）
    if (clickedTab || hadCandidate) {
      const deadline = Date.now() + pollMs;
      while (Date.now() < deadline) {
        const sel = await firstQrSelector(page);
        if (sel && (await isQrCanvasDrawable(page, sel))) {
          const shot = await shotElement(page, sel);
          if (shot) return { ok: true, buffer: shot, selector: sel };
        }
        await sleep(pollIntervalMs);
      }
    }

    // 整页兜底：① 页面尚未渲染（无候选无 tab）→ 外层 runCtripLoginFlow 会重试；
    // ② 轮询超时（canvas 一直未绘制）→ 同上。均标记 fallback，调用方不得当他成功图推送
    const shot = await screenshot({ fullPage: false });
    return { ok: true, buffer: shot, selector: 'full_page', fallback: true };
  } catch (err) {
    return { ok: false, error: `二维码截取失败: ${err.message}` };
  }
}

// 二维码候选选择器（按优先级）：canvas 优先（真机结构），img 兜底（老版/降级结构）
const QR_SELECTORS = [
  '[data-testid="qrCodeBox"] canvas',
  '.qrcode-box canvas',
  '.qrcode-box img',
  '.qrcode img',
  '.login-code img',
  'img[src*="qrcode"]',
  'img[src*="qrCode"]',
  '.scan-code img',
];

// 点击「扫码登录」tab 后轮询 canvas 渲染的总超时与间隔（探针 v4 实测 1s+ 完成绘制）
const QR_CANVAS_POLL_MS = 8000;
const QR_CANVAS_POLL_INTERVAL_MS = 500;

// 画布出现到可截取的像素校验（探针 v4 实测阈值）：
// 非透明像素 > 500（约全像素 2%）或 toDataURL 长度 > 5000 视为已绘制。
// fake page 无 evaluate → 直接视为可截取（测试兼容）。
async function isQrCanvasDrawable(page, selector) {
  if (typeof page.evaluate !== 'function') return true;
  const info = await page
    .evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el || el.tagName !== 'CANVAS') return { drawable: true }; // img 等非 canvas 直接放行
      let dataUrlLen = 0, nonTransparent = 0;
      try {
        dataUrlLen = el.toDataURL('image/png').length;
        const ctx = el.getContext('2d');
        if (ctx) {
          const d = ctx.getImageData(0, 0, el.width, el.height).data;
          for (let p = 0; p < d.length; p += 4) if (d[p + 3] > 0) nonTransparent++;
        }
      } catch {
        return { drawable: false };
      }
      return { drawable: nonTransparent > 500 || dataUrlLen > 5000, nonTransparent, dataUrlLen };
    }, selector)
    .catch(() => ({ drawable: false }));
  return Boolean(info.drawable);
}

async function firstQrSelector(page) {
  for (const sel of QR_SELECTORS) {
    if ((await page.locator(sel).first().count().catch(() => 0)) > 0) return sel;
  }
  return null;
}

async function shotElement(page, selector) {
  try {
    const buf = await page.locator(selector).first().screenshot({ timeout: 5000 });
    return buf && buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

// ---- 登录流程（用户扫码，脚本只等待） ----
// deps: { launchPersistentContext, sendImage, sendText, sleep, now, getCookies }
// sendImage(buffer, { caption })：二维码推送（必需）；sendText(content)：成功反馈/引导文案（可选但强烈建议）
// 返回 { ok, reason?, profileDir, userId?, durationMs }
export async function runCtripLoginFlow({
  userId = '',
  headless = true,
  timeoutMs = CTRIP_LOGIN_TIMEOUT_MS,
  deps = {},
} = {}) {
  const uid = String(userId ?? '').trim();
  if (uid && !ctripProfileDirForUser(uid)) {
    return { ok: false, reason: `invalid_user_id: ${uid}` };
  }
  const profileDir = resolveLoginProfileDir(uid);
  // 双保险：TMPDIR 失效时 Playwright mkdtemp 报 ENOENT，登录流程直接崩
  ensureUsableTmpdir();
  const launchFn = deps.launchPersistentContext || (await import('cloakbrowser')).launchPersistentContext;
  const sendImage = deps.sendImage;
  const sendText = deps.sendText;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const clock = deps.now || (() => Date.now());
  const t0 = clock();

  const browser = await launchFn({
    userDataDir: ensureProfileDir(profileDir),
    headless,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1440, height: 900 },
    args: buildLaunchArgs(uid),
    // 拟人化（反爬加固）：登录页停留 5 分钟 + 拟人鼠标/键盘，
    // 降低行为评分。careful 预设最稳，对登录流程无副作用。
    humanize: true,
    humanPreset: 'careful',
  });
  const context = browser;
  const pages = context.pages?.() || [];
  const page = pages[0] || (await context.newPage());
  // 页面必须前置（2026-10-28 实测）：后台标签页被 Chromium 节流，
  // 二维码 canvas 可能永不渲染 → 登录流程必然超时。
  // 用可选调用兼容测试桩（fake page 无此方法）。
  try {
    await page.bringToFront?.();
  } catch {
    /* 忽略：测试桩或无此 API 的实现 */
  }

  try {
    const nav = await page.goto(CTRIP_LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // 登录页必须 2xx/3xx；404 等错误页直接失败，避免把错误页截图当二维码推送
    if (nav && nav.status && nav.status() >= 400) {
      return { ok: false, reason: `登录页加载失败 HTTP ${nav.status()} ${CTRIP_LOGIN_URL}` };
    }

    // 等二维码出现再截取（最多 20s）：元素截图命中才算成功，整页兜底（fallback）继续重试，
    // 避免把“页面正常但二维码未渲染”的空白图推给用户（v2 失败根因）
    let qr = { ok: false, error: '二维码超时未出现' };
    for (let i = 0; i < 10; i++) {
      qr = await captureQrCode(page);
      if (qr.ok && qr.buffer && qr.buffer.length > 0 && !qr.fallback) break;
      await sleep(2000);
    }
    if (!qr.ok || !qr.buffer || !qr.buffer.length || qr.fallback) {
      const detail = qr.fallback
        ? '二维码未在页面渲染（多次重试均为空白兜底图）'
        : (qr.error || '空图');
      return { ok: false, reason: `二维码获取失败: ${detail}` };
    }
    if (sendImage) {
      const sent = await sendImage(qr.buffer, { caption: '携程登录二维码——请用微信/携程 App 扫码完成登录' });
      if (sent && sent.success === false) {
        return { ok: false, reason: `二维码推送失败: ${sent.error || '未知'}` };
      }
    } else {
      return { ok: false, reason: '未提供 sendImage 推送通道，无法将二维码送达用户' };
    }

    // 轮询登录结果：检测 cookie 票据出现（宽松判据）
    // T7 二维码自动刷新：携程登录二维码约 2~3 分钟失效；页面 canvas 重绘后重截对比，
    // 内容变化才重推新码（同一张图不轰炸），扫码窗口内用户拿到的永远是活码。
    const deadline = clock() + timeoutMs;
    let loggedIn = false;
    let lastQrBuffer = qr.buffer;
    let lastQrPushAt = clock();
    while (clock() < deadline) {
      const cookies = deps.getCookies
        ? await deps.getCookies().catch(() => [])
        : await page.context().cookies().catch(() => []);
      const names = cookies.map((c) => c.name);
      if (inferLoginStateFromCookies(names)) {
        // 票据出现后再等 2s 让服务端会话稳定
        await sleep(2000);
        loggedIn = true;
        break;
      }

      // 到重推间隔：重截二维码；canvas 已重绘（内容变化）才推送新码
      if (sendImage && clock() - lastQrPushAt >= CTRIP_QR_REPUSH_INTERVAL_MS) {
        lastQrPushAt = clock();
        try {
          const fresh = await captureQrCode(page);
          if (
            fresh?.ok &&
            fresh.buffer?.length &&
            !fresh.fallback &&
            !fresh.buffer.equals(lastQrBuffer)
          ) {
            const sent = await sendImage(fresh.buffer, {
              caption: '二维码已自动更新——请扫最新二维码完成登录',
            });
            if (sent && sent.success === false) {
              return { ok: false, reason: `二维码更新推送失败: ${sent.error || '未知'}`, profileDir };
            }
            lastQrBuffer = fresh.buffer;
          }
        } catch {
          /* 重截失败不影响主流程：老码可能仍有效，继续等扫码 */
        }
      }
      await sleep(3000);
    }

    if (!loggedIn) {
      return { ok: false, reason: `等待扫码超时(${Math.round(timeoutMs / 1000)}s)，请重新发起登录`, profileDir };
    }
    // 登录成功反馈（T4 用户明确要求）：二维码扫完后机器人立即告知结果，不再无反馈
    if (typeof sendText === 'function') {
      try {
        await sendText(CTRIP_LOGIN_SUCCESS_TEXT);
      } catch {
        /* 反馈发送失败不否定登录成功本身 */
      }
    }
    return {
      ok: true,
      profileDir,
      userId: uid,
      durationMs: clock() - t0,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

// ---- 登录态探测（供采集前门禁检查） ----
// 打开探测酒店详情页 → 判断门禁。返回 { ok, state: 'logged_in'|'login_wall'|'error', reason }
// userId 可选：传则探测该用户的 per-user profile（T4），不传则系统 profile（兼容旧行为）
export async function checkCtripLoginState({ userId = '', launchPersistentContext, probeUrl = CTRIP_PROBE_HOTEL_URL } = {}) {
  const uid = String(userId ?? '').trim();
  const profileDir = resolveLoginProfileDir(uid);
  const launchFn = launchPersistentContext || (await import('cloakbrowser')).launchPersistentContext;
  let browser = null;
  try {
    browser = await launchFn({
      userDataDir: ensureProfileDir(profileDir),
      headless: true,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      viewport: { width: 1440, height: 900 },
      args: buildLaunchArgs(uid),
    });
    const page = (browser.pages?.() || [])[0] || (await browser.newPage());
    await page.goto(probeUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // 等接口数据渲染（最多 20s）
    await page.waitForTimeout(8000);

    const info = await page
      .evaluate(() => {
        const btns = [...document.querySelectorAll('button, a, span')]
          .map((b) => (b.textContent || '').trim())
          .filter((t) => t && t.length <= 12);
        const loginText = btns.find((t) => t.includes('登录看低价') || t.includes('登录后查看')) || '';
        return { buttonText: loginText, hasLoginButton: loginText.length > 0 };
      })
      .catch((e) => ({ evaluateError: e.message }));

    const state = detectLoginWall(info);
    if (state === 'login_wall') return { ok: true, state: 'login_wall', reason: '探测页出现登录门禁（登录看低价），登录态已失效' };
    if (state === 'logged_in') return { ok: true, state: 'logged_in', reason: '探测页无登录门禁，登录态有效' };
    return { ok: true, state: 'error', reason: `页面判定未知: ${JSON.stringify(info)}` };
  } catch (err) {
    return { ok: false, state: 'error', reason: `登录态探测失败: ${err.message}` };
  } finally {
    await browser?.close().catch(() => {});
  }
}

// ---- 失效通知（企微 webhook 兑底通道） ----
// 主通道是 ctripSessionService 的私聊推送（失效→通知→自动推新二维码）；
// 本函数保留给无 AibotIdentity 的场景（CLI/群机器人 webhook），文案与自动重绑流程对齐。
export async function notifyCtripLoginExpired({ webhookKey, sendText } = {}) {
  if (!webhookKey || typeof sendText !== 'function') {
    return { ok: false, reason: '缺少 webhookKey 或 sendText 通道，未发送失效通知' };
  }
  const content = [
    '🔑 携程登录态已失效',
    '',
    '你名下携程酒店的采集已暂停（价格需登录态解锁）。',
    '系统会自动推送新的登录二维码到你的私聊，请扫码重新绑定；',
    '若 7 分钟内未收到二维码，请联系管理员在后台重新发起登录。',
  ].join('\n');
  const sent = await sendText(webhookKey, { content });
  return sent?.success === false ? { ok: false, reason: sent.error || '发送失败' } : { ok: true };
}
