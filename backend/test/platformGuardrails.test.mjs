// 平台护栏三件套（2026-10-17 事故复盘驱动）：
// 事故①飞书渠道业务依赖缺失 → 已配对用户被回「你还没有监控中的门店」（静默降级，2 小时才定位）
// 事故②aibot daemon 跑 5 天前旧代码（磁盘已改、进程未重启，无任何可见信号）
// 事故③（预研）飞书事件有重投递机制 → 可能重复回复
//
// 护栏原则：错误必须「响」，不能静默降级——部署时发现 > 用户使用时发现。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('护栏①依赖契约自检：缺依赖立刻点名，不静默降级', () => {
  it('契约清单覆盖指令路由所需的全部业务能力', async () => {
    const m = await import('../src/aibot/depsContract.mjs');
    assert.ok(Array.isArray(m.REQUIRED_BUSINESS_DEPS), '应导出业务依赖清单');
    const required = [
      'listUserHotels', 'listAllHotelsOverview', 'searchHotelRows',
      'addMonitorHotel', 'removeMonitorHotel', 'getMonitorCompetitors', 'updateCompetitors',
      'getTodayPrice', 'getOverview', 'getFuturePrices', 'getAdvice',
      'getCompetitorCompare', 'getRecentAlerts', 'getMyPlan', 'triggerScrapeNow',
      'getAlertPushMode', 'setAlertPushMode', 'setUserNotifyMode', 'touchIdentity',
    ];
    for (const key of required) {
      assert.ok(m.REQUIRED_BUSINESS_DEPS.includes(key), `契约应包含业务依赖 ${key}`);
    }
  });

  it('缺依赖时抛错并逐项点名缺失函数', async () => {
    const { assertDepsContract } = await import('../src/aibot/depsContract.mjs');
    assert.throws(
      () => assertDepsContract({}, { label: 'test-channel' }),
      (err) => /test-channel/.test(err.message) && /listUserHotels/.test(err.message),
      '缺依赖必须抛错并指出渠道与缺失项',
    );
  });

  it('依赖齐备时原样返回', async () => {
    const { assertDepsContract, REQUIRED_BUSINESS_DEPS } = await import('../src/aibot/depsContract.mjs');
    const deps = {};
    for (const key of REQUIRED_BUSINESS_DEPS) deps[key] = () => {};
    assert.equal(assertDepsContract(deps, { label: 'ok' }), deps);
  });

  it('requireIdentity 才校验身份三键（飞书身份由适配器负责，业务层不应携带）', async () => {
    const { assertDepsContract, REQUIRED_BUSINESS_DEPS } = await import('../src/aibot/depsContract.mjs');
    const businessOnly = {};
    for (const key of REQUIRED_BUSINESS_DEPS) businessOnly[key] = () => {};
    // 默认不要求身份键
    assertDepsContract(businessOnly, { label: 'feishu' });
    // 企微 daemon 场景要求身份键
    assert.throws(
      () => assertDepsContract(businessOnly, { label: 'daemon', requireIdentity: true }),
      /findIdentity/,
    );
  });

  it('真实企微 daemon 依赖与真实飞书业务依赖都通过契约（防今日事故复发）', async () => {
    const { buildDbDeps } = await import('../src/aibot/daemon.mjs');
    const { assertDepsContract } = await import('../src/aibot/depsContract.mjs');
    const { getFeishuBusinessDeps } = await import('../src/feishu/wsManager.mjs');
    assertDepsContract(await buildDbDeps(), { label: 'aibot-daemon', requireIdentity: true });
    assertDepsContract(await getFeishuBusinessDeps(), { label: 'feishu-channel' });
  });

  it('两个渠道在启动/建连路径上真的调用断言（不是只写模块不接线）', () => {
    assert.match(readSrc('../src/feishu/wsManager.mjs'), /assertDepsContract/, '飞书建连路径应校验依赖契约');
    assert.match(readSrc('../src/aibot/daemon.mjs'), /assertDepsContract/, '企微 daemon 依赖解析应校验契约');
  });
});

describe('护栏②版本可见：进程跑的哪版代码一眼可见', () => {
  it('getBuildInfo 输出代码版本、磁盘最新改动时间与陈旧判定', async () => {
    const { getBuildInfo } = await import('../src/util/buildInfo.mjs');
    const info = await getBuildInfo();
    assert.ok(typeof info.rev === 'string' && info.rev.length > 0, '应给出代码版本标识');
    assert.ok(info.diskLatestMtime, '应给出磁盘代码最新改动时间');
    assert.ok(typeof info.stale === 'boolean', '应给出「进程是否落后于磁盘代码」判定');
  });

  it('/health 暴露版本信息（curl 即可自查是否跑了旧代码）', () => {
    const app = readSrc('../src/app.mjs');
    assert.match(app, /getBuildInfo/, 'health 应输出版本信息');
  });
});

describe('护栏③消息幂等去重：平台重投递不重复回复', () => {
  it('同一消息只处理一次，TTL 到期后可再处理', async () => {
    const { shouldProcessMessage, resetMessageDedupForTest } = await import('../src/util/messageDedup.mjs');
    resetMessageDedupForTest();
    assert.equal(shouldProcessMessage('feishu:msg-1'), true, '首次应处理');
    assert.equal(shouldProcessMessage('feishu:msg-1'), false, '重投递应被丢弃');
    resetMessageDedupForTest();
    assert.equal(shouldProcessMessage('feishu:msg-2', 0), true, 'TTL=0 视为立即过期');
    assert.equal(shouldProcessMessage('feishu:msg-2', 0), true, '过期后可再次处理（防误杀）');
  });

  it('无消息ID时放行（不能因缺ID误杀真实消息）', async () => {
    const { shouldProcessMessage, resetMessageDedupForTest } = await import('../src/util/messageDedup.mjs');
    resetMessageDedupForTest();
    assert.equal(shouldProcessMessage(''), true);
    assert.equal(shouldProcessMessage(null), true);
    assert.equal(shouldProcessMessage(undefined), true);
  });

  it('两个渠道的入站路径都接了去重', () => {
    assert.match(readSrc('../src/feishu/wsManager.mjs'), /shouldProcessMessage/, '飞书入站应去重');
    assert.match(readSrc('../src/aibot/daemon.mjs'), /shouldProcessMessage/, '企微入站应去重');
  });
});
