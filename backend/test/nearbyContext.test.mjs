import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildNearbyDisplayRows,
  normalizeCompetitorResponseState,
} from '../src/services/nearbyContext.mjs';

describe('nearby context helpers', () => {
  it('normalizes cached nearby candidates and competitors on read', () => {
    const state = normalizeCompetitorResponseState({
      hotelId: 'WYN4514502',
      nearbyCandidates: [
        { hotelId: 'JJXRSEH803742', name: '凯里亚德酒店（郑州只有河南海昌公园店）', distance: 2.2 },
      ],
      competitorHotels: [
        { hotelId: 'JJXRSEH803742', name: '凯里亚德酒店（郑州只有河南海昌公园店）', distance: 2.2 },
      ],
    });

    assert.equal(state.nearbyCandidates[0]?.distance, 2200);
    assert.equal(state.competitorHotels[0]?.distance, 2200);
    assert.deepEqual(state.nearbyHotelIds, ['JJXRSEH803742']);
  });

  it('falls back to monitor competitors when scrape record nearby is empty', () => {
    const rows = buildNearbyDisplayRows(
      { nearby: [] },
      {
        competitorHotels: [
          { hotelId: 'WYN4514502', name: '维也纳国际酒店（郑州方特只有河南海昌公园店）', distance: 2.2 },
        ],
      },
      'JJXRSEH803742',
      '2026-04-08T10:00:00.000Z',
      3
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.hotelId, 'WYN4514502');
    assert.equal(rows[0]?.distance, 2200);
    assert.equal(rows[0]?.scrapedAt, '2026-04-08T10:00:00.000Z');
  });
});
