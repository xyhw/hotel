// src/util/phone.mjs — 手机号工具（2026-10-26）
// 用途：注册/资料页可选填手机号；飞书机器人按手机号自动匹配已有 App 账号。
// 飞书 contact API 的 mobile 形如 "+8613510300720"（带国家码前缀），
// 本项目统一存裸 11 位（1[3-9]\d{9}），匹配前必须剥离前缀。
//
// 非必填字段：空串/null/undefined 一律归一为 ''（不设值），绝不报错。

// 归一化：+86/86 前缀剥离、空格与横线清理；非法（非 1[3-9] 开头、位数不足）返回 ''。
export function normalizePhone(raw) {
  let s = String(raw ?? '').replace(/[\s\-()]/g, '');
  if (!s) return '';
  s = s.replace(/^\+?(?:86)?(?=1)/, ''); // +86 / 86 前缀剥离（保留 1 开头主体）
  return isValidPhone(s) ? s : '';
}

// 校验：大陆手机号 1[3-9] 开头 11 位。
export function isValidPhone(raw) {
  const s = String(raw ?? '').replace(/[\s\-()]/g, '').replace(/^\+?(?:86)?(?=1)/, '');
  return /^1[3-9]\d{9}$/.test(s);
}
