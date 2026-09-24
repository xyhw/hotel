import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// P3 首页驾驶舱：三态结构 + 组件约定 + 接口复用断言
const homeSource = readFileSync(new URL('../src/pages/Home.vue', import.meta.url), 'utf8');

const cockpitCard = readFileSync(new URL('../src/components/HotelCockpitCard.vue', import.meta.url), 'utf8');
const competitorStrip = readFileSync(new URL('../src/components/CompetitorStrip.vue', import.meta.url), 'utf8');
const latestAlertsCard = readFileSync(new URL('../src/components/LatestAlertsCard.vue', import.meta.url), 'utf8');

describe('h5 home cockpit three states', () => {
  it('renders add-hotel guide when no hotel has been added', () => {
    // 态一：未添加 → 引导卡 + 添加我的酒店按钮
    assert.ok(homeSource.includes('claimedHotels.length===0'));
    assert.ok(homeSource.includes('添加你的酒店，开启价格监控'));
    assert.ok(homeSource.includes('添加我的酒店'));
  });

  it('renders cockpit with competitor strip and latest alerts once claimed', () => {
    // 态二：驾驶舱主卡 + 竞争圈 + 最新预警
    assert.ok(homeSource.includes('HotelCockpitCard'));
    assert.ok(homeSource.includes('CompetitorStrip'));
    assert.ok(homeSource.includes('LatestAlertsCard'));
    assert.ok(homeSource.includes('最新预警'));
  });

  it('uses a bottom-sheet selector for multiple hotels', () => {
    assert.ok(homeSource.includes('claimedHotels.length > 1'));
    assert.ok(homeSource.includes('当前酒店'));
    assert.ok(homeSource.includes('选择我的酒店'));
    assert.ok(homeSource.includes('van-popup'));
    assert.ok(homeSource.includes('teleport="body"'));
    assert.ok(homeSource.includes('showHotelSelector'));
    assert.ok(homeSource.includes('selectHotel'));
    assert.equal(homeSource.includes('hotel-chips'), false);
  });

  it('keeps the selector hidden for a single hotel', () => {
    assert.ok(homeSource.includes('v-if="claimedHotels.length > 1"'));
  });

  it('removes legacy search box from home', () => {
    // 首页不再承载搜索表单，/search 页独立承担
    assert.equal(homeSource.includes('去搜索'), false);
    assert.equal(homeSource.includes('keywordPlaceholder'), false);
  });

  it('gates claim-more entry by hotelLimit', () => {
    // 免费用户不显示添加其他酒店入口，避免点击即 403
    assert.ok(homeSource.includes('canClaimMore'));
    assert.ok(homeSource.includes('hotelLimit'));
  });
});

describe('h5 cockpit components contract', () => {
  it('HotelCockpitCard exposes price/trend/freshness from props', () => {
    assert.ok(cockpitCard.includes("defineProps"));
    assert.ok(cockpitCard.includes('latestPrice'));
    assert.ok(cockpitCard.includes('sparkline'));
    assert.ok(cockpitCard.includes('hasToday'));
    // status.sparkline 是最近 N 次采集值，不得误标成“日”
    assert.ok(cockpitCard.includes('近${sp.length}次'));
    assert.equal(cockpitCard.includes('近${sp.length}日'), false);
    // 0% 必须显示持平箭头，不能误标为下跌
    assert.ok(cockpitCard.includes("trendPct > 0 ? '↑' : trendPct < 0 ? '↓' : '→'"));
  });

  it('CompetitorStrip compares competitor price against my price', () => {
    assert.ok(competitorStrip.includes('myPrice'));
    assert.ok(competitorStrip.includes('调整竞争圈'));
  });

  it('LatestAlertsCard renders severity and relative time', () => {
    assert.ok(latestAlertsCard.includes('severity'));
    assert.ok(latestAlertsCard.includes('relativeTime'));
    assert.ok(latestAlertsCard.includes('pendingCount'));
  });
});

describe('h5 home data sources', () => {
  it('reuses existing endpoints without new backend routes', () => {
    // detail 接口复用：latestRooms 提供本店价，nearby 提供竞对价
    assert.ok(homeSource.includes("getMonitorDetail"));
    assert.ok(homeSource.includes("'today'"));
    assert.ok(homeSource.includes('latestRooms'));
    assert.ok(homeSource.includes('nearby'));
  });

  it('degrades gracefully on partial failures', () => {
    // 各路请求 catch 降级，不因单路失败白屏
    assert.ok(homeSource.includes('.catch(() => ({ alerts: [] }))'));
    assert.ok(homeSource.includes('.catch(() => ({ unreadCount: 0, pendingCount: 0 }))'));
    // 主列表失败必须显示重试，不能误显示“未认领”
    assert.ok(homeSource.includes('重新加载'));
    assert.ok(homeSource.includes('loadError'));
  });

  it('guards multi-hotel detail requests against stale responses', () => {
    assert.ok(homeSource.includes('requestedHotelId'));
    assert.ok(homeSource.includes('let detailRequestSeq = 0'));
    assert.ok(homeSource.includes('const requestSeq = ++detailRequestSeq'));
    assert.ok(homeSource.includes('requestSeq !== detailRequestSeq'));
    assert.ok(homeSource.includes('currentHotelId.value !== requestedHotelId'));
  });

  it('writes the normalized alert summary returned by the API', () => {
    assert.ok(homeSource.includes('alertSummary.value ='));
    assert.ok(homeSource.includes('unreadCount: Number(alertResp?.unreadCount || 0)'));
    assert.ok(homeSource.includes('pendingCount: Number(alertResp?.pendingCount || 0)'));
  });
});
