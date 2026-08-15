import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { reapOrphanedScrapeJobs } from '../src/services/scrapeService.mjs';

function createMockModel({ modified = 0, throwOn = null } = {}) {
  const calls = [];
  return {
    calls,
    async updateMany(filter, update) {
      calls.push({ filter, update });
      if (throwOn) throw new Error(throwOn);
      return { modified, acknowledged: true };
    },
  };
}

describe('reapOrphanedScrapeJobs', () => {
  it('returns running jobs to queued state and preserves already queued jobs', async () => {
    const model = createMockModel({ modified: 38 });
    const count = await reapOrphanedScrapeJobs(model);

    assert.equal(count, 38);
    assert.equal(model.calls.length, 1);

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
});
