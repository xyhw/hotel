#!/usr/bin/env node
import assert from 'node:assert/strict';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import dotenv from '../backend/node_modules/dotenv/lib/main.js';
import mongoose from '../backend/node_modules/mongoose/index.js';
import { chromium, request } from '../backend/node_modules/playwright/index.mjs';

import User from '../backend/src/models/User.mjs';
import MonitorList from '../backend/src/models/MonitorList.mjs';
import ScrapeJob from '../backend/src/models/ScrapeJob.mjs';
import ScrapeRecord from '../backend/src/models/ScrapeRecord.mjs';
import Alert from '../backend/src/models/Alert.mjs';
import AlertRule from '../backend/src/models/AlertRule.mjs';
import Order from '../backend/src/models/Order.mjs';
import CreditAccount from '../backend/src/models/CreditAccount.mjs';
import CreditLedger from '../backend/src/models/CreditLedger.mjs';
import CreditOrder from '../backend/src/models/CreditOrder.mjs';
import CreditRechargeRequest from '../backend/src/models/CreditRechargeRequest.mjs';
import OperationLog from '../backend/src/models/OperationLog.mjs';
import AiAdviceFeedback from '../backend/src/models/AiAdviceFeedback.mjs';
import AiAdvicePageCache from '../backend/src/models/AiAdvicePageCache.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(repoRoot, '.env') });

const API_BASE_URL = process.env.API_BASE_URL || 'http://127.0.0.1:3000';
const H5_BASE_URL = process.env.H5_BASE_URL || 'http://127.0.0.1:5173';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/hotelradar';
const HEADLESS = process.env.HEADLESS !== '0';
const RUN_ID = Date.now();

const appOpenid = `codex-h5-detail-smoke-${RUN_ID}`;
const adminOpenid = `codex-h5-detail-smoke-admin-${RUN_ID}`;
const jinjiangHotelId = `smoke-jj-${RUN_ID}`;
const huazhuProviderHotelId = `smoke-hz-${RUN_ID}`;
const huazhuHotelId = `huazhu:${huazhuProviderHotelId}`;

function log(message) {
  console.log(`[monitor-detail-live-smoke] ${message}`);
}

function formatJson(value) {
  return JSON.stringify(value, null, 2);
}

async function ensureOk(response, label) {
  const status = response.status();
  const bodyText = await response.text();
  assert.ok(
    response.ok(),
    `${label} expected 2xx, got ${status}\n${bodyText}`
  );

  if (!bodyText) return {};
  try {
    return JSON.parse(bodyText);
  } catch {
    throw new Error(`${label} returned non-JSON body:\n${bodyText}`);
  }
}

async function createToken(api, openid) {
  const response = await api.get(`/api/auth/dev-login?openid=${encodeURIComponent(openid)}`);
  const body = await ensureOk(response, `dev-login ${openid}`);
  assert.ok(body.token, `dev-login ${openid} did not return token`);
  return body.token;
}

async function getMe(api, token) {
  const response = await api.get('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await ensureOk(response, 'auth/me');
  assert.ok(body?._id || body?.id, `auth/me missing id:\n${formatJson(body)}`);
  return body;
}

async function addMonitor(api, token, payload) {
  const response = await api.post('/api/hotels/monitor', {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    data: payload,
  });
  return ensureOk(response, `add monitor ${payload.hotelId || payload.providerHotelId || payload.name}`);
}

async function deleteMonitor(api, token, hotelId) {
  const response = await api.delete(`/api/hotels/monitor/${encodeURIComponent(hotelId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return ensureOk(response, `delete monitor ${hotelId}`);
}

async function waitForText(page, text, timeout = 15000) {
  await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
}

async function openDetail(page, hotelId) {
  await page.goto(`${H5_BASE_URL}/hotel/${encodeURIComponent(hotelId)}`, {
    waitUntil: 'domcontentloaded',
  });
  await waitForText(page, '酒店详情');
}

async function assertDetailHeader(page, expected) {
  await waitForText(page, expected.hotelName);
  await waitForText(page, expected.providerLabel);
  await waitForText(page, expected.city);
  await waitForText(page, expected.brand);
  await waitForText(page, expected.address);
  if (expected.providerHotelId) {
    await waitForText(page, `ID ${expected.providerHotelId}`);
  }
}

async function removeMonitorFromDetail(page) {
  await page.getByRole('button', { name: '移除监控' }).click();
  const dialog = page.locator('.van-dialog').last();
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await dialog.getByRole('button', { name: '确认' }).click();
  await page.waitForURL('**/monitors', { timeout: 15000 });
}

async function cleanupUsers() {
  const allOpenids = [appOpenid, adminOpenid];
  let connectedHere = false;
  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(MONGODB_URI);
      connectedHere = true;
    }

    const users = await User.find({
      $or: [
        { openid: { $in: allOpenids } },
        { wechatOpenId: { $in: allOpenids } },
      ],
    }, {
      _id: 1,
      openid: 1,
      wechatOpenId: 1,
    }).lean();

    if (!users.length) {
      log('cleanup skipped: no temp users found');
      return;
    }

    const userIds = users.map((user) => user._id);
    const opLogOpenids = [
      ...new Set(
        users.flatMap((user) => [user.openid, user.wechatOpenId].filter(Boolean))
      ),
    ];

    const [
      monitorsResult,
      jobsResult,
      recordsResult,
      alertsResult,
      alertRulesResult,
      ordersResult,
      creditAccountResult,
      creditLedgerResult,
      creditOrderResult,
      creditRechargeResult,
      aiFeedbackResult,
      aiCacheResult,
      opLogResult,
      userResult,
    ] = await Promise.all([
      MonitorList.deleteMany({ userId: { $in: userIds } }),
      ScrapeJob.deleteMany({ userId: { $in: userIds } }),
      ScrapeRecord.deleteMany({ userId: { $in: userIds } }),
      Alert.deleteMany({ userId: { $in: userIds } }),
      AlertRule.deleteMany({ userId: { $in: userIds } }),
      Order.deleteMany({ userId: { $in: userIds } }),
      CreditAccount.deleteMany({ userId: { $in: userIds } }),
      CreditLedger.deleteMany({ userId: { $in: userIds } }),
      CreditOrder.deleteMany({ userId: { $in: userIds } }),
      CreditRechargeRequest.deleteMany({ userId: { $in: userIds } }),
      AiAdviceFeedback.deleteMany({ userId: { $in: userIds } }),
      AiAdvicePageCache.deleteMany({ userId: { $in: userIds } }),
      opLogOpenids.length
        ? OperationLog.deleteMany({ $or: [{ userId: { $in: userIds } }, { openid: { $in: opLogOpenids } }] })
        : OperationLog.deleteMany({ userId: { $in: userIds } }),
      User.deleteMany({ _id: { $in: userIds } }),
    ]);

    log(
      `cleanup ok users=${userResult.deletedCount || 0} `
      + `monitors=${monitorsResult.deletedCount || 0} `
      + `jobs=${jobsResult.deletedCount || 0} `
      + `records=${recordsResult.deletedCount || 0} `
      + `alerts=${alertsResult.deletedCount || 0} `
      + `alertRules=${alertRulesResult.deletedCount || 0} `
      + `orders=${ordersResult.deletedCount || 0} `
      + `creditAccounts=${creditAccountResult.deletedCount || 0} `
      + `creditLedgers=${creditLedgerResult.deletedCount || 0} `
      + `creditOrders=${creditOrderResult.deletedCount || 0} `
      + `creditRechargeRequests=${creditRechargeResult.deletedCount || 0} `
      + `aiFeedback=${aiFeedbackResult.deletedCount || 0} `
      + `aiCaches=${aiCacheResult.deletedCount || 0} `
      + `opLogs=${opLogResult.deletedCount || 0}`
    );
  } finally {
    if (connectedHere) {
      await mongoose.disconnect();
    }
  }
}

let api;
let browser;
let context;

try {
  log(`API_BASE_URL=${API_BASE_URL}`);
  log(`H5_BASE_URL=${H5_BASE_URL}`);

  api = await request.newContext({ baseURL: API_BASE_URL });

  const healthResponse = await api.get('/health');
  assert.equal(healthResponse.status(), 200, 'backend /health not ready');

  const appToken = await createToken(api, appOpenid);
  await createToken(api, adminOpenid);
  const me = await getMe(api, appToken);

  log(`temp user ready id=${me._id || me.id}`);

  const addedJinjiang = await addMonitor(api, appToken, {
    hotelId: jinjiangHotelId,
    name: 'Smoke 锦江详情验证酒店',
    city: '上海',
    brand: '测试锦江',
    address: '上海市测试路 88 号',
  });
  assert.equal(addedJinjiang?.item?.hotelId, jinjiangHotelId);

  const addedHuazhu = await addMonitor(api, appToken, {
    providerId: 'huazhu',
    providerHotelId: huazhuProviderHotelId,
    name: 'Smoke 华住详情验证酒店',
    city: '郑州',
    brand: '测试华住',
    address: '郑州市中牟县文创路 66 号',
  });
  assert.equal(addedHuazhu?.item?.hotelId, huazhuHotelId);

  browser = await chromium.launch({ headless: HEADLESS });
  context = await browser.newContext();
  await context.addInitScript((token) => {
    window.localStorage.setItem('token', token);
  }, appToken);

  const page = await context.newPage();

  await openDetail(page, jinjiangHotelId);
  await assertDetailHeader(page, {
    hotelName: 'Smoke 锦江详情验证酒店',
    providerLabel: '锦江',
    city: '上海',
    brand: '测试锦江',
    address: '上海市测试路 88 号',
    providerHotelId: jinjiangHotelId,
  });
  log('jinjiang detail header ok');

  await removeMonitorFromDetail(page);
  log('detail remove redirect ok');

  await openDetail(page, huazhuHotelId);
  await assertDetailHeader(page, {
    hotelName: 'Smoke 华住详情验证酒店',
    providerLabel: '华住',
    city: '郑州',
    brand: '测试华住',
    address: '郑州市中牟县文创路 66 号',
    providerHotelId: huazhuProviderHotelId,
  });
  log('huazhu detail header ok');

  await deleteMonitor(api, appToken, huazhuHotelId);
  await openDetail(page, huazhuHotelId);
  await page.waitForURL('**/monitors', { timeout: 15000 });
  log('deleted detail 404 redirect ok');

  log('ALL PASSED');
} catch (error) {
  console.error('[monitor-detail-live-smoke][FAIL]', error);
  process.exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (api) await api.dispose().catch(() => {});
  await cleanupUsers().catch((error) => {
    console.error('[monitor-detail-live-smoke][CLEANUP_FAIL]', error);
    process.exitCode = 1;
  });
}
