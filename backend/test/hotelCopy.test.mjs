import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const hotelsSource = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');
const adminLogsSource = readFileSync(new URL('../../admin/src/views/Logs.vue', import.meta.url), 'utf8');

describe('hotel add copy contract', () => {
  it('returns the unified success message without changing the action code', () => {
    assert.ok(hotelsSource.includes('酒店添加成功，接下来可以设置竞争圈。'));
    assert.ok(hotelsSource.includes("opLog('monitor.add'"));
  });

  it('uses 添加酒店 as the admin display label', () => {
    assert.ok(adminLogsSource.includes('label="添加酒店" value="monitor.add"'));
    assert.ok(adminLogsSource.includes("'monitor.add': '添加酒店'"));
  });
});
