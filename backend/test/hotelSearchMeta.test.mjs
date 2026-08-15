import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeProviderSearchResult } from '../src/services/hotelSearch.mjs';

describe('hotel search meta normalization', () => {
  it('adds default provider sorting meta for legacy array results', () => {
    const result = normalizeProviderSearchResult([
      { hotelId: 'JJ001', name: '上海静安门店' },
    ], 'jinjiang');

    assert.equal(result.rows.length, 1);
    assert.deepEqual(result.meta, {
      providerId: 'jinjiang',
      providerLabel: '锦江',
      searchMode: 'default',
      sortText: '按锦江官方搜索结果排序',
    });
  });

  it('merges custom provider meta from structured search results', () => {
    const result = normalizeProviderSearchResult({
      rows: [{ hotelId: 'huazhu:2000521', name: '全季上海延安路酒店' }],
      meta: {
        searchMode: 'prompt_nearby',
        promptName: '郑州方特欢乐世界',
        sortText: '已按“郑州方特欢乐世界”周边排序',
      },
    }, 'huazhu');

    assert.equal(result.rows.length, 1);
    assert.deepEqual(result.meta, {
      providerId: 'huazhu',
      providerLabel: '华住',
      searchMode: 'prompt_nearby',
      promptName: '郑州方特欢乐世界',
      sortText: '已按“郑州方特欢乐世界”周边排序',
    });
  });
});
