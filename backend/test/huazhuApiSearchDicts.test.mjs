import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeHuazhuSearchDicts } from '../src/lib/huazhu-api.mjs';

describe('normalizeHuazhuSearchDicts', () => {
  it('maps mini-program prompt items to hotel list searchDicts shape', () => {
    const rows = normalizeHuazhuSearchDicts([
      {
        searchKey: 'Poi',
        searchValue: '34.767309,113.932376',
        displayName: '郑州方特欢乐世界',
      },
    ]);

    assert.deepEqual(rows, [
      {
        key: 'Poi',
        value: '34.767309,113.932376',
        name: '郑州方特欢乐世界',
      },
    ]);
  });

  it('keeps already-normalized entries and removes duplicates', () => {
    const rows = normalizeHuazhuSearchDicts([
      { key: 'Poi', value: '1,2', name: 'A' },
      { searchKey: 'Poi', searchValue: '1,2', name: 'A' },
      { key: 'Brand', value: 'HanTing', displayName: '汉庭' },
    ]);

    assert.deepEqual(rows, [
      { key: 'Poi', value: '1,2', name: 'A' },
      { key: 'Brand', value: 'HanTing', name: '汉庭' },
    ]);
  });
});
