import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  startFeishuAppConnection,
  stopFeishuAppConnection,
  getActiveConnectionStatus,
  setMockWsClientFactoryForTest,
} from '../src/feishu/wsManager.mjs';

describe('feishu/wsManager 长连接管理与事件分发', () => {
  beforeEach(async () => {
    await stopFeishuAppConnection('cli_test_1');
  });

  it('缺少 appId 或 appSecret 时建连失败', async () => {
    const r1 = await startFeishuAppConnection('', 'sec');
    assert.equal(r1.ok, false);
    const r2 = await startFeishuAppConnection('cli', '');
    assert.equal(r2.ok, false);
  });

  it('使用模拟 WSClient 成功启动长连接并维护状态', async () => {
    let started = false;

    setMockWsClientFactoryForTest((config) => ({
      config,
      start: async ({ eventDispatcher }) => {
        started = true;
        assert.ok(eventDispatcher);
      },
      close: async () => {
        started = false;
      },
    }));

    const res = await startFeishuAppConnection('cli_test_1', 'sec_1');
    assert.equal(res.ok, true);
    assert.equal(res.status, 'connected');
    assert.equal(started, true);

    const st = getActiveConnectionStatus('cli_test_1');
    assert.equal(st.status, 'connected');
    assert.ok(st.startedAt instanceof Date);

    // 重复调用幂等，返回已连接
    const resDup = await startFeishuAppConnection('cli_test_1', 'sec_1');
    assert.equal(resDup.ok, true);

    // 停止连接
    const stopRes = await stopFeishuAppConnection('cli_test_1');
    assert.equal(stopRes.ok, true);
    assert.equal(started, false);

    const stAfter = getActiveConnectionStatus('cli_test_1');
    assert.equal(stAfter.status, 'idle');
  });

  it('WSClient 启动抛异常时状态置 error 并返回失败', async () => {
    setMockWsClientFactoryForTest(() => ({
      start: async () => {
        throw new Error('WebSocket handshake 401');
      },
      close: async () => {},
    }));

    const res = await startFeishuAppConnection('cli_test_1', 'sec_bad');
    assert.equal(res.ok, false);
    assert.match(res.error, /401/);

    const st = getActiveConnectionStatus('cli_test_1');
    assert.equal(st.status, 'error');
    assert.match(st.lastError, /401/);
  });
});
