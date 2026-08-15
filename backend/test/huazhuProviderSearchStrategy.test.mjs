import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildHuazhuKeywordVariants,
  rerankHuazhuSearchRows,
  shouldUseHuazhuKeywordFallback,
} from '../src/services/scrapeProviders/huazhuProvider.mjs';

describe('huazhu provider stable search strategy', () => {
  it('builds controlled keyword variants for stable fallback search', () => {
    const variants = buildHuazhuKeywordVariants('上海全季上海延安路酒店（静安寺店）', '上海');

    assert.deepEqual(variants, [
      '上海全季上海延安路酒店（静安寺店）',
      '上海全季上海延安路酒店',
      '全季上海延安路酒店',
      '上海全季上海延安路',
    ]);
  });

  it('reranks exact hotel-name matches ahead of fuzzy matches', () => {
    const rows = rerankHuazhuSearchRows([
      { hotelId: 'huazhu:2', name: '全季上海延安西路酒店', city: '上海', brand: '全季' },
      { hotelId: 'huazhu:1', name: '全季上海延安路酒店', city: '上海', brand: '全季' },
      { hotelId: 'huazhu:3', name: '汉庭上海延安路酒店', city: '上海', brand: '汉庭' },
    ], '全季上海延安路酒店', { cityName: '上海' });

    assert.equal(rows[0]?.hotelId, 'huazhu:1');
  });

  it('triggers keyword fallback when prompt results do not stably hit the hotel name', () => {
    const shouldFallback = shouldUseHuazhuKeywordFallback([
      { hotelId: 'huazhu:2', name: '汉庭郑州高新区店', city: '郑州', brand: '汉庭' },
      { hotelId: 'huazhu:3', name: '海友郑州高新区店', city: '郑州', brand: '海友' },
    ], '全季郑州方特店', { cityName: '郑州' }, { searchMode: 'prompt' });

    assert.equal(shouldFallback, true);
  });

  it('skips extra keyword fallback when existing rows already hit stably', () => {
    const shouldFallback = shouldUseHuazhuKeywordFallback([
      { hotelId: 'huazhu:1', name: '全季上海延安路酒店', city: '上海', brand: '全季' },
    ], '全季上海延安路酒店', { cityName: '上海' }, { searchMode: 'prompt' });

    assert.equal(shouldFallback, false);
  });
});
