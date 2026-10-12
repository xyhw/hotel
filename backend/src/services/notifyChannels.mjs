// src/services/notifyChannels.mjs - B2.4 通知通道注册表
// 现阶段仅企微通道实装（webhook 群机器人 + aibot 长连接）；公众号/飞书为预留通道：
// 后台可先配置（SystemConfig admin.channels），通道接入后发送前经 canUseChannel 检查生效。
// multiChannelEnabled（档位开关）只约束预留通道；企微为基础通道不受其限制。
// 设计文档：docs/superpowers/specs/2026-10-08-plan-redesign-design.md §5.2 #9、§10 B2 第 6 条。
import SystemConfig from '../models/SystemConfig.mjs';
import { getUserEntitlements } from './entitlements.mjs';

export const NOTIFY_CHANNEL_CONFIG_KEY = 'admin.channels';

// code 唯一；basic=true 为企微基础通道（现网唯一实装出口，multiChannelEnabled 不约束）
export const NOTIFY_CHANNELS = [
  { code: 'wecom_webhook', label: '企业微信群机器人', implemented: true, basic: true, defaultEnabled: true },
  { code: 'wecom_aibot', label: '企微智能机器人（长连接）', implemented: true, basic: true, defaultEnabled: true },
  { code: 'wechat_oa', label: '微信公众号（预留）', implemented: false, basic: false, defaultEnabled: false },
  { code: 'feishu', label: '飞书（预留）', implemented: false, basic: false, defaultEnabled: false },
];

export function getChannelDef(code) {
  return NOTIFY_CHANNELS.find((c) => c.code === String(code || '')) || null;
}

// 读后台配置并按注册表默认值合并；未知 code 配置原样保留（防注册表演进丢配置）
export async function getNotifyChannelsConfig() {
  const row = await SystemConfig.findOne({ key: NOTIFY_CHANNEL_CONFIG_KEY }).lean();
  const saved = row?.value || {};
  const merged = {};
  for (const ch of NOTIFY_CHANNELS) {
    merged[ch.code] = {
      enabled: saved?.[ch.code]?.enabled === undefined ? ch.defaultEnabled : saved[ch.code].enabled === true,
      config: saved?.[ch.code]?.config && typeof saved[ch.code].config === 'object' ? saved[ch.code].config : {},
    };
  }
  return merged;
}

export async function saveNotifyChannelConfig(code, { enabled, config } = {}) {
  const def = getChannelDef(code);
  if (!def) return { ok: false, error: '未知通道' };
  const current = await getNotifyChannelsConfig();
  const next = {
    ...current,
    [def.code]: {
      enabled: enabled === undefined ? current[def.code].enabled : enabled === true,
      config: config === undefined ? current[def.code].config : config,
    },
  };
  await SystemConfig.findOneAndUpdate(
    { key: NOTIFY_CHANNEL_CONFIG_KEY },
    { key: NOTIFY_CHANNEL_CONFIG_KEY, value: next },
    { upsert: true, new: true }
  );
  return { ok: true, channel: next[def.code] };
}

export async function isChannelEnabled(code) {
  const def = getChannelDef(code);
  if (!def) return false;
  const cfg = await getNotifyChannelsConfig();
  return cfg[def.code]?.enabled === true;
}

// 预留通道接入后的发送前统一检查（本阶段提供契约，尚无调用方）：
// 未实装 / 后台未启用 / 档位 multiChannelEnabled=false 均拒绝；企微基础通道不受档位开关约束。
export async function canUseChannel(user, code) {
  const def = getChannelDef(code);
  if (!def) return { ok: false, code: 'channel_unknown' };
  if (!def.implemented) return { ok: false, code: 'channel_not_implemented' };
  if (!(await isChannelEnabled(def.code))) return { ok: false, code: 'channel_disabled' };
  if (!def.basic) {
    const ent = await getUserEntitlements(user);
    if (ent?.multiChannelEnabled !== true) return { ok: false, code: 'plan_not_allowed' };
  }
  return { ok: true };
}
