import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { reapOrphanedScrapeJobs, isScrapeJobExpired } from '../src/services/scrapeService.mjs';

function createMockModel({ modified = 0, modifiedPerCall = null, throwOn = null } = {}) {
  const calls = [];
  return {
    calls,
    async updateMany(filter, update) {
      calls.push({ filter, update });
      if (throwOn) throw new Error(throwOn);
      if (modifiedPerCall) return { modified: modifiedPerCall[calls.length - 1] ?? 0, acknowledged: true };
      return { modified, acknowledged: true };
    },
  };
}

describe('reapOrphanedScrapeJobs', () => {
  it('returns running jobs to queued state and preserves already queued jobs', async () => {
    const model = createMockModel({ modifiedPerCall: [38, 0] });
    const count = await reapOrphanedScrapeJobs(model);

    assert.equal(count, 38);
    assert.equal(model.calls.length, 2);

    const { filter, update } = model.calls[0];
    assert.deepEqual(filter, { status: 'running' });
    assert.equal(update.$set.status, 'queued');
    assert.equal(update.$set.errorMessage, 'resumed_after_restart');
    assert.equal(update.$set.errorCode, 'RESUMED');
    assert.equal(update.$set.errorLayer, 'RESTART');
    assert.equal(update.$set.channelUsed, '');
    assert.equal(update.$set.startedAt, null);
    assert.equal(update.$set.finishedAt, null);
  });

  it('returns 0 when no orphaned jobs exist', async () => {
    const model = createMockModel({ modified: 0 });
    const count = await reapOrphanedScrapeJobs(model);
    assert.equal(count, 0);
  });

  it('returns 0 and swallows error when model throws', async () => {
    const model = createMockModel({ throwOn: 'db connection lost' });
    const count = await reapOrphanedScrapeJobs(model);
    assert.equal(count, 0);
  });

  it('fails queued jobs whose checkIn is older than the stale window', async () => {
    const model = createMockModel({ modifiedPerCall: [3, 2] });
    const count = await reapOrphanedScrapeJobs(model);

    assert.equal(count, 5);
    assert.equal(model.calls.length, 2);

    const [resumeCall, expireCall] = model.calls;
    assert.deepEqual(resumeCall.filter, { status: 'running' });
    assert.equal(resumeCall.update.$set.status, 'queued');
    assert.deepEqual(expireCall.filter.status, 'queued');
    assert.ok(expireCall.filter.checkIn, 'should filter by checkIn');
    assert.ok(expireCall.filter.checkIn.$ne === '');
    assert.ok(typeof expireCall.filter.checkIn.$lt === 'string');
    assert.equal(expireCall.update.$set.status, 'failed');
    assert.equal(expireCall.update.$set.errorCode, 'EXPIRED');
    assert.equal(expireCall.update.$set.errorLayer, 'QUEUE');
  });

  it('expires stale jobs only (keeps fresh ones)', async () => {
    const model = createMockModel({ modified: 0 });
    await reapOrphanedScrapeJobs(model);

    const expireCall = model.calls[1];
    // cutoff = today - 2 天；今天和昨天的 checkIn 都不应被命中
    const today = new Date();
    const fmt = (d) => d.toISOString().slice(0, 10);
    const yesterday = new Date(today.getTime() - 24 * 3600 * 1000);
    assert.ok(expireCall.filter.checkIn.$lt <= fmt(today));
    assert.ok(expireCall.filter.checkIn.$lt <= fmt(yesterday));
  });
});

describe('isScrapeJobExpired', () => {
  it('returns true for checkIn older than the stale window', () => {
    const old = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    assert.equal(isScrapeJobExpired({ checkIn: old }), true);
  });

  it('returns false for recent or empty checkIn', () => {
    const recent = new Date().toISOString().slice(0, 10);
    assert.equal(isScrapeJobExpired({ checkIn: recent }), false);
    assert.equal(isScrapeJobExpired({ checkIn: '' }), false);
    assert.equal(isScrapeJobExpired({}), false);
    assert.equal(isScrapeJobExpired(null), false);
  });
});
