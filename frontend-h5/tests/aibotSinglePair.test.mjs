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

  it('配对卡片根据可交互机器人数量呈现多态', () => {
    const s = read('src/pages/RobotNotice.vue');
    assert.match(s, /listIdentityBots/);
    assert.match(s, /identityBots/);
    assert.match(s, /还没有可用的机器人/);
    // 2026-10-17 拍板：「全部选择」=双平台都收，向导只列未配对平台的机器人
    // （pairableBots），已全配对时显示提示而非重复配对入口。
    assert.doesNotMatch(s, /identityBots\.length > 1/, '选择器不应只在多机器人时显示');
    assert.match(s, /pairableBots/, '向导应基于未配对平台列表');
    assert.match(s, /企微和飞书都能收到你的告警了/, '全配对时应有口语化提示而非重复配对入口');
  });

  it('aibot.ts 提供 identity/bots 数据源，identity/code 入参为安全 id', () => {
    const s = read('src/services/aibot.ts');
    assert.match(s, /identity\/bots/);
    assert.match(s, /\{\s*id\s*\}|\{ id: botDbId \}/);
  });
});
