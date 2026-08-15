import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getActiveProviders, normalizeProviderIds } from '../src/services/scrapeProviders/registry.mjs';

describe('search provider registry', () => {
  it('keeps jinjiang and huazhu enabled by default', () => {
    const providers = getActiveProviders(undefined);
    const ids = providers.map((item) => item.id).sort();

    assert.deepEqual(ids, ['huazhu', 'jinjiang']);
  });

  it('normalizes custom provider ids', () => {
    assert.deepEqual(normalizeProviderIds('jinjiang, huazhu, jinjiang'), ['jinjiang', 'huazhu']);
    assert.deepEqual(normalizeProviderIds(['huazhu', 'jinjiang', 'huazhu']), ['huazhu', 'jinjiang']);
  });
});

