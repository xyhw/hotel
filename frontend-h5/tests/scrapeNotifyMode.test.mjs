// frontend-h5/tests/scrapeNotifyMode.test.mjs
// 契约测试:采集播报频率三档（每次采集 / 每天一次 / 仅告警），
// 配置落在告警通知独立页 /notify-settings，服务层透传 scrapeNotifyMode。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('profile.ts 的 NotificationConfig 与服务方法支持 scrapeNotifyMode', () => {
  const src = read('../src/services/profile.ts')
  assert.ok(src.includes('scrapeNotifyMode'), 'NotificationConfig 应包含 scrapeNotifyMode')
  assert.ok(
    src.includes("'every' | 'daily' | 'alerts_only'"),
    'scrapeNotifyMode 应为三档联合类型',
  )
  // updateNotificationConfig 入参同样支持
  const updater = src.slice(src.indexOf('export async function updateNotificationConfig'))
  assert.ok(updater.includes('scrapeNotifyMode'), 'updateNotificationConfig 应接受 scrapeNotifyMode')
})

test('NotifySettings 页提供「采集播报」入口与三档弹窗', () => {
  const src = read('../src/pages/NotifySettings.vue')
  assert.ok(src.includes('采集播报'), '应有采集播报区块')
  assert.ok(src.includes('播报频率'), '应有播报频率单元格')
  assert.ok(src.includes('scrapeModeLabel'), '应展示当前档位文案')
  assert.ok(src.includes('scrapeVisible'), '应有档位选择弹窗')
  assert.ok(
    src.includes("saveScrapeMode('every')") || src.includes("onScrapeModeClick('every')"),
    '应支持切换到每次采集',
  )
  assert.ok(
    src.includes("saveScrapeMode('daily')") || src.includes("onScrapeModeClick('daily')"),
    '应支持切换到每天一次',
  )
  assert.ok(
    src.includes("saveScrapeMode('alerts_only')") || src.includes("onScrapeModeClick('alerts_only')"),
    '应支持切换到仅告警',
  )
  assert.ok(src.includes('scrapeNotifyMode'), '应读取并回写 scrapeNotifyMode')
})

test('三档文案语义与后端一致', () => {
  const src = read('../src/pages/NotifySettings.vue')
  assert.ok(src.includes('每次采集都播报'), '档位一文案')
  assert.ok(src.includes('每天一次(AI 日报)'), '档位二文案')
  assert.ok(src.includes('不播报(仅告警)'), '档位三文案')
  assert.ok(src.includes('8 点') || src.includes('下午 2 点'), '应说明日报生成时机')
})
