// src/config/redis.mjs - Redis 连接
import { createClient } from 'redis';

let client;

export async function connectRedis() {
  const url = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  const disabled = String(process.env.REDIS_DISABLED || '').toLowerCase() === 'true';
  if (disabled) {
    console.log('ℹ️ Redis 已禁用（REDIS_DISABLED=true）');
    return;
  }

  client = createClient({
    url,
    socket: {
      connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS || 2000),
      // 连接失败时快速失败，交给上层降级处理，避免启动卡死
      reconnectStrategy: () => false,
    },
  });

  client.on('error', (err) => console.error('Redis 错误:', err?.message || err));

  try {
    await client.connect();
    console.log('✅ Redis 连接成功');
  } catch (err) {
    try { await client.quit(); } catch {}
    client = null;
    throw err;
  }
}

export function getRedis() {
  if (!client) throw new Error('Redis 未初始化');
  return client;
}

// 工具函数
export async function cacheGet(key) {
  if (!client || !client.isOpen) return null;
  try {
    const val = await client.get(key);
    return val ? JSON.parse(val) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key, value, ttlSeconds = 300) {
  if (!client || !client.isOpen) return;
  try {
    await client.setEx(key, ttlSeconds, JSON.stringify(value));
  } catch {}
}

export async function cacheDel(key) {
  if (!client || !client.isOpen) return;
  try {
    await client.del(key);
  } catch {}
}
