// 源码断言:单聊配对入口存在且调用正确 API。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

describe('H5 单聊配对入口', () => {
  it('aibot.ts 暴露配对口令 API', () => {
    const s = read('src/services/aibot.ts');
    assert.match(s, /identity\/code/, '缺少 identity/code 调用');
    assert.match(s, /generateIdentityCode|getIdentities|deleteIdentity/);
  });

  it('配对目标取安全视图 id，不再传原始 botId', () => {
    const s = read('src/pages/RobotNotice.vue');
    assert.doesNotMatch(s, /generateIdentityCode\(\s*targetBot\.botId/);
    assert.match(s, /generateIdentityCode\(\s*targetBot\.id/);
  });

  it('配对卡片根据可交互机器人数量呈现三态', () => {
    const s = read('src/pages/RobotNotice.vue');
    assert.match(s, /listIdentityBots/);
    assert.match(s, /identityBots/);
    assert.match(s, /暂无可交互机器人/);
    assert.match(s, /identityBots\.length > 1/);
  });

  it('aibot.ts 提供 identity/bots 数据源，identity/code 入参为安全 id', () => {
    const s = read('src/services/aibot.ts');
    assert.match(s, /identity\/bots/);
    assert.match(s, /\{\s*id\s*\}|\{ id: botDbId \}/);
  });
});
