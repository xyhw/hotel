import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { HotelScraper, SCRAPER_CHANNEL_KEYS } from '../src/lib/scraper.mjs';

describe('scraper provider-aware channel isolation', () => {
  it('initializes independent channel buckets per provider route', () => {
    const scraper = new HotelScraper();

    assert.deepEqual(SCRAPER_CHANNEL_KEYS, [
      'jj_h5',
      'jj_pc',
      'jj_browser',
      'hz_v2',
      'hz_legacy',
      'ctrip_browser',
    ]);
    assert.deepEqual(Object.keys(scraper._channelStates), SCRAPER_CHANNEL_KEYS);
  });

  it('respects forceMode with provider-aware channel classes', () => {
    const scraper = new HotelScraper();

    scraper.setMode('api');
    assert.equal(scraper._allowChannel('jj_h5'), true);
    assert.equal(scraper._allowChannel('jj_pc'), true);
    assert.equal(scraper._allowChannel('hz_v2'), true);
    assert.equal(scraper._allowChannel('hz_legacy'), true);
    assert.equal(scraper._allowChannel('jj_browser'), false);
    // ctrip 只有浏览器通道：api 模式下不可用，browser 模式下可用
    assert.equal(scraper._allowChannel('ctrip_browser'), false);

    scraper.setMode('browser');
    assert.equal(scraper._allowChannel('jj_browser'), true);
    assert.equal(scraper._allowChannel('jj_h5'), false);
    assert.equal(scraper._allowChannel('hz_v2'), false);
    assert.equal(scraper._allowChannel('ctrip_browser'), true);
  });
});
