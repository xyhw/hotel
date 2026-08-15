import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseRefreshFlag,
  shouldRefreshCompetitorCandidates,
} from '../src/routes/hotels.mjs';

describe('hotel competitor cache policy', () => {
  it('parses explicit refresh flags only', () => {
    assert.equal(parseRefreshFlag('1'), true);
    assert.equal(parseRefreshFlag('true'), true);
    assert.equal(parseRefreshFlag('on'), true);
    assert.equal(parseRefreshFlag('0'), false);
    assert.equal(parseRefreshFlag(''), false);
    assert.equal(parseRefreshFlag(undefined), false);
  });

  it('uses cached candidates by default when nearby data already exists', () => {
    const shouldRefresh = shouldRefreshCompetitorCandidates({
      lat: 31.2,
      lng: 121.4,
      nearbyCandidates: [{ hotelId: 'huazhu:1', name: '全季上海延安路酒店' }],
    }, false);

    assert.equal(shouldRefresh, false);
  });

  it('refreshes when cache is empty for hotels with coordinates', () => {
    const shouldRefresh = shouldRefreshCompetitorCandidates({
      lat: 31.2,
      lng: 121.4,
      nearbyCandidates: [],
    }, false);

    assert.equal(shouldRefresh, true);
  });

  it('refreshes when force refresh is requested', () => {
    const shouldRefresh = shouldRefreshCompetitorCandidates({
      lat: 31.2,
      lng: 121.4,
      nearbyCandidates: [{ hotelId: 'huazhu:1' }],
    }, true);

    assert.equal(shouldRefresh, true);
  });

  it('never refreshes when the monitored hotel has no coordinates', () => {
    const shouldRefresh = shouldRefreshCompetitorCandidates({
      lat: null,
      lng: null,
      nearbyCandidates: [],
    }, true);

    assert.equal(shouldRefresh, false);
  });
});
