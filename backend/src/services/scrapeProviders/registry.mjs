import { jinjiangProvider } from './jinjiangProvider.mjs';
import { huazhuProvider } from './huazhuProvider.mjs';
import { ctripProvider } from './ctripProvider.mjs';

const DEFAULT_PROVIDER_IDS = ['jinjiang', 'huazhu', 'ctrip'];

export function normalizeProviderIds(rawIds, fallbackIds = DEFAULT_PROVIDER_IDS) {
  const source = Array.isArray(rawIds)
    ? rawIds
    : String(rawIds || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

  const ids = source.length ? source : fallbackIds;
  return [...new Set(ids.map((value) => String(value || '').trim()).filter(Boolean))];
}

export function createProviderRegistry(providers = []) {
  const map = new Map();
  for (const provider of providers) {
    const id = String(provider?.id || '').trim();
    if (!id) throw new Error('scrape_provider_missing_id');
    map.set(id, provider);
  }

  return {
    ids() {
      return [...map.keys()];
    },
    has(id) {
      return map.has(String(id || '').trim());
    },
    get(id) {
      return map.get(String(id || '').trim());
    },
  };
}

export function resolveProviders(registry, rawIds, fallbackIds = DEFAULT_PROVIDER_IDS) {
  const ids = normalizeProviderIds(rawIds, fallbackIds);
  const missing = ids.filter((id) => !registry.has(id));
  if (missing.length) {
    throw new Error(`Unknown scrape providers: ${missing.join(', ')}`);
  }
  return ids.map((id) => registry.get(id));
}

export const defaultProviderRegistry = createProviderRegistry([
  jinjiangProvider,
  huazhuProvider,
  ctripProvider,
]);

export function getActiveProviders(rawIds = process.env.SCRAPE_SEARCH_PROVIDERS, registry = defaultProviderRegistry) {
  return resolveProviders(registry, rawIds);
}

