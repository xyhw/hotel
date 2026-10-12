#!/usr/bin/env node
// scripts/ctrip-login.mjs — 携程登录态绑定 CLI（T1）
// 功能：启动 CloakBrowser → 打开携程登录页 → 截二维码 → 企微推送 → 用户扫码 → 登录态持久化到
//       backend/data/ctrip-profile/（下次采集自动复用）
// 用法：
//   node scripts/ctrip-login.mjs --webhook-key <KEY>            # 推送二维码到企微群
//   node scripts/ctrip-login.mjs --webhook-key <KEY> --headless # 无头模式（NAS 无显示器时）
// 安全边界：脚本不代填账号密码、不绕过验证码；登录动作完全由用户手动完成。
//
// 设计文档: docs/superpowers/specs/2026-10-08-ctrip-provider-design.md §6

import 'dotenv/config';
import config from '../src/lib/config.mjs';
import { sendWecomBotImage, sendWecomBotMarkdown } from '../src/services/wecomBotService.mjs';
import { runCtripLoginFlow, CTRIP_PROFILE_DIR, CTRIP_LOGIN_URL } from '../src/lib/ctrip-session.mjs';

function parseArg(name) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  const envKey = `CTRIP_${name.replace(/-/g, '_').toUpperCase()}`;
  return process.env[envKey];
}

async function main() {
  const webhookKey = parseArg('webhook-key');
  // 默认继承 config.CTRIP.headless（NAS 无显示器 → 无头）；--headed 显式有头（本地调试）
  const headless = process.argv.includes('--headed')
    ? false
    : process.argv.includes('--headless') || process.env.CTRIP_HEADLESS === '1' || config.CTRIP.headless;
  const timeoutS = Number(parseArg('timeout') || 300);

  console.log('🔐 携程登录态绑定');
  console.log(`  登录页: ${CTRIP_LOGIN_URL}`);
  console.log(`  profile: ${CTRIP_PROFILE_DIR}`);
  console.log(`  模式: ${headless ? 'headless' : '有头(headless=false)'} | 等待扫码超时: ${timeoutS}s`);
  console.log(`  企微推送: ${webhookKey ? '✅ 已配置' : '❌ 未配置(--webhook-key)'}`);

  if (!webhookKey) {
    console.error('\n❌ 缺少 --webhook-key（或环境变量 CTRIP_WEBHOOK_KEY）。\n  二维码需要推送到你的企微群，请提供群机器人 webhook key。');
    process.exit(1);
  }

  const result = await runCtripLoginFlow({
    headless,
    timeoutMs: timeoutS * 1000,
    deps: {
      sendImage: async (buffer, opts = {}) => {
        const sent = await sendWecomBotImage(webhookKey, buffer);
        if (sent.success) {
          await sendWecomBotMarkdown(webhookKey, { content: `${opts.caption || ''}\n> 5 分钟内未扫码二维码会过期；过期请重跑本脚本。` });
        }
        return sent;
      },
    },
  });

  if (result.ok) {
    console.log(`\n✅ 登录成功！耗时 ${Math.round(result.durationMs / 1000)}s`);
    console.log(`  登录态已持久化到 ${result.profileDir}`);
    console.log('  后续采集将自动复用该凭证。');
    await sendWecomBotMarkdown(webhookKey, {
      content: '✅ 携程登录绑定成功\n价格采集已解锁登录态，下次任务自动复用。',
    });
    process.exit(0);
  } else {
    console.error(`\n❌ ${result.reason}`);
    await sendWecomBotMarkdown(webhookKey, { content: `❌ 携程登录绑定失败\n${result.reason}` });
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ 登录脚本异常:', err);
  process.exit(1);
});