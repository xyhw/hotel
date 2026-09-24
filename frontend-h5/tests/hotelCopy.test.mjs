import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sources = {
  home: read('../src/pages/Home.vue'),
  search: read('../src/pages/Search.vue'),
  monitors: read('../src/pages/MonitorList.vue'),
  analytics: read('../src/pages/Analytics.vue'),
  competitors: read('../src/pages/Competitors.vue'),
  strip: read('../src/components/CompetitorStrip.vue'),
  app: read('../src/App.vue'),
};

const userFacing = Object.values(sources).join('\n');

describe('hotel add copy', () => {
  it('uses add-my-hotel copy across user-facing pages', () => {
    assert.ok(sources.home.includes('添加你的酒店，开启价格监控'));
    assert.ok(sources.home.includes('添加我的酒店'));
    assert.ok(sources.home.includes('添加其他酒店'));
    assert.ok(sources.search.includes('添加为我的酒店'));
    assert.ok(sources.search.includes('酒店添加成功，接下来可以设置竞争圈。'));
  });

  it('removes legacy claim and join-monitor actions from H5', () => {
    for (const legacy of ['立即认领', '认领酒店', '去认领酒店', '加入监控']) {
      assert.equal(userFacing.includes(legacy), false, `仍存在旧文案：${legacy}`);
    }
  });

  it('labels the bottom navigation as 我的酒店', () => {
    assert.ok(sources.app.includes('<van-tabbar-item to="/monitors">我的酒店</van-tabbar-item>'));
    assert.equal(sources.app.includes('>监控列表</van-tabbar-item>'), false);
  });
});
