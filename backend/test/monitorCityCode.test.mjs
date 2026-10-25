import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ②-a 竞争圈坐标反查：城市名→锦江 cityCode 兜底解析（utils/city-codes 安全壳）。
// 设计：联想/详情行未带 cityCode（如携程酒店）时按城市名查表补齐，
// 查不到/查表异常一律返回空串，绝不阻断加监控主流程。注入 cityCodes 则纯查表（离线可测）。
import { resolveCityCodeSafe } from '../src/utils/city-codes.mjs';

const MAP = { 上海: 'AR01', 邯郸: 'AR02' };

describe('②-a resolveCityCodeSafe 城市码兜底解析', () => {
  it('精确命中返回 AR 码', async () => {
    assert.equal(await resolveCityCodeSafe('上海', { cityCodes: MAP }), 'AR01');
  });

  it('模糊命中：输入带市后缀（上海市 → 上海）', async () => {
    assert.equal(await resolveCityCodeSafe('上海市', { cityCodes: MAP }), 'AR01');
  });

  it('查不到返回空串（不抛错、不阻断加监控）', async () => {
    assert.equal(await resolveCityCodeSafe('不存在的城市', { cityCodes: MAP }), '');
  });

  it('空城市名直接返回空串（不触发查表）', async () => {
    assert.equal(await resolveCityCodeSafe('', { cityCodes: MAP }), '');
    assert.equal(await resolveCityCodeSafe('   ', { cityCodes: MAP }), '');
  });

  it('查表异常吞掉返回空串', async () => {
    const badMap = new Proxy({}, { ownKeys: () => { throw new Error('boom'); } });
    assert.equal(await resolveCityCodeSafe('上海', { cityCodes: badMap }), '');
  });
});
