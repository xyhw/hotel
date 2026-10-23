// 2026-10-17 真实事故：用户飞书配对成功后发指令，机器人回「你还没有监控中的门店」。
// 根因：daemon（企微链路）注入了 500 行完整业务依赖，而飞书链路只注入了身份适配器，
// listUserHotels 等业务函数全空 → commandRouter 回退空列表。
// 修复原则（用户架构拍板）：内容生产层单源——业务依赖从 daemon 提取复用，渠道只做渲染投递。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as daemon from '../src/aibot/daemon.mjs';
import { getFeishuBusinessDeps } from '../src/feishu/wsManager.mjs';

describe('飞书链路业务依赖注入（内容生产层单源）', () => {
  it('daemon 导出 buildDbDeps 供渠道层复用', () => {
    assert.equal(typeof daemon.buildDbDeps, 'function', 'buildDbDeps 应为导出函数（daemon/飞书同源复用）');
  });

  it('getFeishuBusinessDeps 返回平台无关业务依赖全集', async () => {
    const deps = await getFeishuBusinessDeps();
    const required = [
      // 门店查询与管理
      'listUserHotels', 'listAllHotelsOverview', 'searchHotelRows',
      'addMonitorHotel', 'removeMonitorHotel',
      'getMonitorCompetitors', 'updateCompetitors',
      // 单店数据
      'getTodayPrice', 'getOverview', 'getFuturePrices',
      'getAdvice', 'getCompetitorCompare', 'getRecentAlerts',
      // 套餐与采集
      'getMyPlan', 'triggerScrapeNow',
      // 告警模式
      'getAlertPushMode', 'setAlertPushMode', 'setUserNotifyMode',
      // 通用身份维护
      'touchIdentity',
    ];
    for (const key of required) {
      assert.equal(typeof deps[key], 'function', `业务依赖 ${key} 缺失——飞书指令会回退「暂不支持/无门店」`);
    }
  });

  it('业务依赖不含企微身份三键（身份由 buildFeishuDeps 飞书适配器负责）', async () => {
    const deps = await getFeishuBusinessDeps();
    assert.ok(!('findIdentity' in deps), 'findIdentity 必须由飞书适配器提供，企微版会污染飞书身份查找');
    assert.ok(!('findPendingIdentityByCode' in deps), 'findPendingIdentityByCode 必须由飞书适配器提供');
    assert.ok(!('activateIdentity' in deps), 'activateIdentity 必须由飞书适配器提供');
  });
});
