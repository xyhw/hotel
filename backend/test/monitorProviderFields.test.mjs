import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMonitorDetailHotel,
  buildMonitorNearbyItem,
  buildMonitorStatusItem,
  resolveMonitorNearbySourceRows,
} from '../src/routes/monitor.mjs';

describe('monitor provider field mapping', () => {
  it('keeps provider fields in monitor status rows', () => {
    const status = buildMonitorStatusItem(
      {
        hotelId: 'huazhu:2000521',
        providerId: 'huazhu',
        providerHotelId: '2000521',
        name: '全季上海延安路酒店',
        city: '上海',
        brand: '全季',
        isActive: true,
      },
      {
        scrapedAt: '2026-04-07T10:00:00.000Z',
        date: '2026-04-07',
      },
      '2026-04-07'
    );

    assert.deepEqual(status, {
      hotelId: 'huazhu:2000521',
      providerId: 'huazhu',
      providerHotelId: '2000521',
      name: '全季上海延安路酒店',
      city: '上海',
      brand: '全季',
      isActive: true,
      lastScrape: '2026-04-07T10:00:00.000Z',
      lastDate: '2026-04-07',
      hasToday: true,
      sparkline: [],
    });
  });

  it('infers provider context for monitor detail hotel payloads', () => {
    const hotel = buildMonitorDetailHotel(
      'huazhu:2000521',
      { hotelName: '全季上海延安路酒店' },
      { roomCount: 198, renovationTime: '2024' }
    );

    assert.deepEqual(hotel, {
      hotelId: 'huazhu:2000521',
      providerId: 'huazhu',
      providerHotelId: '2000521',
      hotelName: '全季上海延安路酒店',
      city: '',
      brand: '',
      address: '',
      roomCount: 198,
      renovationTime: '2024',
    });
  });

  it('falls back to monitor metadata when scrape detail is missing', () => {
    const hotel = buildMonitorDetailHotel(
      'huazhu:2000521',
      null,
      {},
      {
        providerId: 'huazhu',
        providerHotelId: '2000521',
        name: '全季上海延安路酒店',
        city: '上海',
        brand: '全季',
        address: '上海市静安区延安中路123号',
        roomCount: 198,
        renovationTime: '2024',
      }
    );

    assert.deepEqual(hotel, {
      hotelId: 'huazhu:2000521',
      providerId: 'huazhu',
      providerHotelId: '2000521',
      hotelName: '全季上海延安路酒店',
      city: '上海',
      brand: '全季',
      address: '上海市静安区延安中路123号',
      roomCount: 198,
      renovationTime: '2024',
    });
  });

  it('keeps provider fields in nearby competitor payloads', () => {
    const nearby = buildMonitorNearbyItem(
      {
        hotelId: 'huazhu:2010001',
        name: '桔子上海静安店',
        minPrice: 388,
        distance: 800,
      },
      '2026-04-07T10:00:00.000Z'
    );

    assert.deepEqual(nearby, {
      hotelId: 'huazhu:2010001',
      providerId: 'huazhu',
      providerHotelId: '2010001',
      name: '桔子上海静安店',
      minPrice: 388,
      distance: 800,
      scrapedAt: '2026-04-07T10:00:00.000Z',
    });
  });

  it('falls back to monitor-level competitor data when scrape record nearby is empty', () => {
    const rows = resolveMonitorNearbySourceRows(
      { nearby: [] },
      {
        competitorHotels: [{ hotelId: 'WYN4514502', name: '维也纳国际酒店（郑州方特只有河南海昌公园店）' }],
        nearbyCandidates: [{ hotelId: 'JJXRSEH803742', name: '凯里亚德酒店（郑州只有河南海昌公园店）' }],
      }
    );

    assert.deepEqual(rows, [
      { hotelId: 'WYN4514502', name: '维也纳国际酒店（郑州方特只有河南海昌公园店）' },
    ]);
  });
});
