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

  it('RobotNotice.vue 含「单聊配对」卡片与口令展示', () => {
    const s = read('src/pages/RobotNotice.vue');
    assert.match(s, /单聊配对/, '缺少单聊配对卡片');
    assert.match(s, /generateIdentityCode/);
  });
});
