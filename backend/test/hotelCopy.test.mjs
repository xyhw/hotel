import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const hotelsSource = readFileSync(new URL('../src/routes/hotels.mjs', import.meta.url), 'utf8');
const adminLogsSource = readFileSync(new URL('../../admin/src/views/Logs.vue', import.meta.url), 'utf8');
const apiGuideSource = readFileSync(new URL('../../docs/API_GUIDE.md', import.meta.url), 'utf8');
const competitorRouteSource = hotelsSource.slice(
  hotelsSource.indexOf("router.get('/monitor/:hotelId/competitors'"),
  hotelsSource.indexOf("router.put('/monitor/:hotelId/competitors'"),
);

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

describe('competitor refresh quality contract', () => {
  it('returns 502 without converting refresh failures to empty candidates', () => {
    assert.ok(competitorRouteSource.includes("res.status(502).json({ error: '候选酒店刷新失败，请稍后重试' })"));
    assert.equal(competitorRouteSource.includes('.catch(() => [])'), false);
  });
});

describe('hotel provider API documentation', () => {
  it('documents providerId for search and provider identity for adding a hotel', () => {
    assert.ok(apiGuideSource.includes('/api/hotels/search?providerId=jinjiang&q=关键词&city=城市'));
    assert.ok(apiGuideSource.includes('`providerId` 为必填'));
    assert.ok(apiGuideSource.includes('`jinjiang`、`huazhu`'));
    assert.ok(apiGuideSource.includes('"providerId": "jinjiang"'));
    assert.ok(apiGuideSource.includes('"providerHotelId": "JJ123"'));
  });
});
