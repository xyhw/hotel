import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  RECHARGE_POINT_OPTIONS,
  getRechargeChannelDefinition,
  listRechargeChannels,
} from '../src/services/creditRechargeChannels.mjs';

describe('credit recharge channels', () => {
  it('returns active manual channel and reserved online payment slots', () => {
    const channels = listRechargeChannels({});

    assert.deepEqual(RECHARGE_POINT_OPTIONS, [100, 200, 500, 1000, 2000, 5000]);
    assert.equal(channels.length, 3);
    assert.equal(channels[0]?.code, 'manual');
    assert.equal(channels[0]?.status, 'active');
    assert.equal(channels[1]?.code, 'wechat');
    assert.equal(channels[1]?.status, 'reserved');
    assert.equal(channels[2]?.code, 'alipay');
    assert.equal(channels[2]?.requestEnabled, true);
  });

  it('keeps wechat channel hint independent from login binding state', () => {
    const bound = getRechargeChannelDefinition('wechat', { wechatOpenId: 'wx_openid' });
    const unbound = getRechargeChannelDefinition('wechat', {});

    assert.equal(bound?.futureHint, unbound?.futureHint);
    assert.match(String(bound?.futureHint || ''), /不会要求绑定微信/);
    assert.equal(getRechargeChannelDefinition('unknown', {}), null);
  });
});
