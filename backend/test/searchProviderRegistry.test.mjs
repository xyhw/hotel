import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getActiveProviders, normalizeProviderIds } from '../src/services/scrapeProviders/registry.mjs';

describe('search provider registry', () => {
  it('keeps jinjiang, huazhu and ctrip enabled by default', () => {
    const providers = getActiveProviders(undefined);
    const ids = providers.map((item) => item.id).sort();

    assert.deepEqual(ids, ['ctrip', 'huazhu', 'jinjiang']);
  });

  it('ctrip provider 提供 searchHotels（T3.2 起搜索+采集双能力）', () => {
    const ctrip = getActiveProviders('ctrip')[0];
    assert.equal(ctrip.id, 'ctrip');
    assert.equal(typeof ctrip.searchHotels, 'function');
    assert.ok(ctrip.capabilities.includes('scrape'));
    assert.ok(ctrip.capabilities.includes('search'));
  });

  it('normalizes custom provider ids', () => {
    assert.deepEqual(normalizeProviderIds('jinjiang, huazhu, jinjiang'), ['jinjiang', 'huazhu']);
    assert.deepEqual(normalizeProviderIds(['huazhu', 'jinjiang', 'huazhu']), ['huazhu', 'jinjiang']);
  });
});

