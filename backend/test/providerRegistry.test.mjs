import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createProviderRegistry,
  normalizeProviderIds,
  resolveProviders,
} from '../src/services/scrapeProviders/registry.mjs';

describe('scrape provider registry', () => {
  it('normalizes provider ids with trimming, dedupe, and default fallback', () => {
    assert.deepEqual(normalizeProviderIds(undefined), ['jinjiang', 'huazhu', 'ctrip']);
    assert.deepEqual(normalizeProviderIds(' jinjiang, jinjiang , test-chain '), ['jinjiang', 'test-chain']);
    assert.deepEqual(normalizeProviderIds(['', '  ', 'foo', 'foo', 'bar']), ['foo', 'bar']);
  });

  it('resolves providers in configured order', () => {
    const registry = createProviderRegistry([
      { id: 'jinjiang', capabilities: ['search'] },
      { id: 'test-chain', capabilities: ['search', 'scrape'] },
    ]);

    const providers = resolveProviders(registry, 'test-chain,jinjiang');
    assert.deepEqual(providers.map((item) => item.id), ['test-chain', 'jinjiang']);
  });

  it('throws on unknown provider ids', () => {
    const registry = createProviderRegistry([{ id: 'jinjiang', capabilities: ['search'] }]);

    assert.throws(
      () => resolveProviders(registry, 'jinjiang,missing'),
      /Unknown scrape providers: missing/
    );
  });
});
