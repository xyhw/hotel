import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import ScrapeJob from '../src/models/ScrapeJob.mjs';

describe('unified scrape queue model contract', () => {
  it('routes main and competitor jobs by providerId in one queue', () => {
    const main = new ScrapeJob({
      userId: '507f1f77bcf86cd799439011',
      hotelId: 'WYN4500008',
      hotelName: '维也纳酒店',
      source: 'scheduler',
      jobType: 'main',
      providerId: 'jinjiang',
    });
    const competitor = new ScrapeJob({
      userId: '507f1f77bcf86cd799439011',
      hotelId: 'WYN4500008',
      hotelName: '维也纳酒店',
      source: 'competitor',
      jobType: 'competitor',
      providerId: 'jinjiang',
      competitorHotelIds: ['JJ61230', 'XRH000033', 'JJJD1691217'],
    });

    assert.equal(main.status, 'queued');
    assert.equal(main.providerId, competitor.providerId);
    assert.equal(competitor.competitorHotelIds.length, 3);
  });

  it('stores shared subscribers on one main job', () => {
    const job = new ScrapeJob({
      userId: '507f1f77bcf86cd799439011',
      hotelId: 'WYN4514502',
      source: 'scheduler',
      jobType: 'main',
      providerId: 'jinjiang',
      sharedUserIds: [
        '507f1f77bcf86cd799439011',
        '507f191e810c19729de860ea',
      ],
    });

    assert.equal(job.sharedUserIds.length, 2);
  });

  it('links derived jobs to their parent main job and target record', () => {
    const parentJobId = '507f1f77bcf86cd799439011';
    const targetScrapeRecordId = '507f191e810c19729de860ea';
    const job = new ScrapeJob({
      userId: '507f191e810c19729de860eb',
      hotelId: 'huazhu:9011845',
      source: 'future7d',
      jobType: 'future7d',
      providerId: 'huazhu',
      parentJobId,
      targetScrapeRecordId,
    });

    assert.equal(String(job.parentJobId), parentJobId);
    assert.equal(String(job.targetScrapeRecordId), targetScrapeRecordId);
    assert.equal(job.priority, 0);
  });
});
