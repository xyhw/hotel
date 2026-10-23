// src/aibot/bindingCode.mjs
// 群绑定口令:HR-XXXXXX(6 位大写字母数字,易口播易手输)。
// 用途:群里「@机器人 绑定 HR-XXXXXX」时证明操作者拿到了 HotelRadar 侧的授权。
// 安全模型:口令短时(15 分钟)有效、哈希入库、单次消费(激活后清空)。

import crypto from 'node:crypto';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去易混淆字符(I,O,0,1)
const CODE_LENGTH = 6;
export const BINDING_CODE_TTL_MS = 15 * 60 * 1000;

export function generateBindingCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `HR-${code}`;
}

// 归一化:容忍 hr- 前缀缺省、大小写、内部空格、全角字符、以及“绑定/口令/配对”等指令前缀词；非法返回 null
// 宽容度优先：用户从 H5 复制的口令可能带引导文案或全角变体，尽量多救回一条有效配对
export function normalizeBindingCode(input) {
  let s = String(input || '')
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!s) return null;
  // 容忍全角变体：全角字母数字与全角连字符（HR－ＸＸＸＸＸＸ）
  s = s.replace(/[Ａ-Ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[－—–]/g, '-');
  // 剥离常见指令前缀词（“绑定口令HR-XXXXXX”/“配对HR-XXXXXX”），剩余部分作为码解析
  s = s.replace(/^(?:绑定|口令|配对|认证码|验证码)+/, '');
  if (!s) return null;
  const code = s.startsWith('HR-') ? s.slice(3) : s;
  if (!/^[A-Z0-9]{6}$/.test(code)) return null;
  return `HR-${code}`;
}

// 哈希:与项目其他 token hash 一律 sha256
export function hashBindingCode(code) {
  return crypto.createHash('sha256').update(String(code || '')).digest('hex');
}

// 有效性判定:口令哈希匹配且未过期(同时兼容群绑定 bindingCode* 与单聊身份 identityCode*)
export function isBindingCodeValid(record, normalizedCode) {
  const hash = record?.identityCodeHash || record?.bindingCodeHash;
  const expireAt = record?.identityCodeExpireAt || record?.bindingCodeExpireAt;
  if (!hash || !expireAt) return false;
  if (isBindingCodeExpired(record)) return false;
  return hash === hashBindingCode(normalizedCode);
}

export function isBindingCodeExpired(record) {
  const expireAt = record?.identityCodeExpireAt || record?.bindingCodeExpireAt;
  if (!expireAt) return true;
  return new Date(expireAt).getTime() <= Date.now();
}
