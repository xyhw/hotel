import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routeSource = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');

describe('hotels route source', () => {
  it('uses the exported nearby candidate normalizer in monitor add flow', () => {
    assert.equal(routeSource.includes('normalizeNearbyCandidates('), false);
    assert.equal(routeSource.includes('normalizeNearbyCandidateRows('), true);
  });
});
