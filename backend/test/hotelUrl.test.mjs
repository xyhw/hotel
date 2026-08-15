import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildHotelDetailUrl, withStayDates } from '../src/utils/hotel-url.mjs';

describe('hotel url helpers', () => {
  it('builds jinjiang urls with the raw hotel id', () => {
    const url = buildHotelDetailUrl('JJ123');

    assert.match(url, /hotel\.bestwehotel\.com/);
    assert.match(url, /hotelId=JJ123/);
  });

  it('builds huazhu urls from stored provider ids', () => {
    const url = buildHotelDetailUrl('huazhu:2000521');

    assert.match(url, /hweb-hotel\.huazhu\.com/);
    assert.match(url, /hotelId=2000521/);
  });

  it('adds stay dates for huazhu urls', () => {
    const url = withStayDates('', 'huazhu:2000521', '2026-04-08', '2026-04-09');

    assert.match(url, /checkIn=2026-04-08/);
    assert.match(url, /checkOut=2026-04-09/);
    assert.match(url, /checkInDate=2026-04-08/);
    assert.match(url, /checkOutDate=2026-04-09/);
  });
});

