// frontend-h5/src/utils/alertGrouping.ts
// 告警分组聚合:同类规则告警合并为一张卡片,避免决策中心被重复告警淹没
//
// 背景:同一家酒店的同一规则(如"库存紧张")每天可能触发 10~30 次,
// 若平铺展示,用户真正关心的"竞对降价"情报会被完全埋没。

export interface AlertLike {
  _id: string
  type?: string
  ruleId?: string
  ruleName?: string
  title?: string
  detail?: string
  severity?: string
  sentAt?: string
  actionSuggestion?: string
  basis?: Record<string, unknown>
  /** P0-2 后端同日聚合：同一天反复触发累加在此字段，不再新增行 */
  occurrenceCount?: number
  firstSeenAt?: string
  lastSeenAt?: string
  [key: string]: any
}

export interface AlertGroup {
  /** 分组唯一键 */
  key: string
  /** 分组规则名(用于卡片标题) */
  ruleName: string
  /** 告警类型 */
  type: string
  /** 最新一条告警(作为卡片代表) */
  latest: AlertLike
  /** 组内全部告警,按时间倒序 */
  alerts: AlertLike[]
  /** 累计触发次数 */
  count: number
  /** 首次触发时间 */
  firstSeenAt: string
  /** 最近触发时间 */
  lastSeenAt: string
  /** 组内全部告警 id(用于批量流转) */
  ids: string[]
}

function toTs(value: any): number {
  if (!value) return 0
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? 0 : t
}

/**
 * 按「规则 + 类型」聚合告警。
 * 同一规则在同一天反复触发的告警会被合并,只保留最新一条作为卡片代表,
 * 其余作为明细可展开查看。
 *
 * @param alerts 原始告警列表
 * @param opts.sameDayOnly 是否只聚合同一自然日的告警(默认 false)
 *   默认跨天聚合同规则告警:真实数据中同一规则会在多天反复触发,
 *   若按天分组仍会产生多张同名卡片,无法解决刷屏问题。
 */
export function groupAlerts(alerts: AlertLike[], opts: { sameDayOnly?: boolean } = {}): AlertGroup[] {
  const sameDayOnly = opts.sameDayOnly === true
  const map = new Map<string, AlertLike[]>()

  for (const a of Array.isArray(alerts) ? alerts : []) {
    if (!a) continue
    const ruleKey = String(a.ruleId || a.ruleName || a.type || 'unknown')
    const typeKey = String(a.type || '')
    // 按自然日分组时,同一天同一规则的多次触发归为一组
    const dayKey = sameDayOnly ? String(a.sentAt || '').slice(0, 10) : ''
    // 分组键：规则 + 类型 + 竞对维度（不同竞对的价格倒挂各自一张卡，不可张冠李戴）
    const competitorKey = String(a.basis?.competitorHotelId || '')
    const key = `${ruleKey}::${typeKey}::${competitorKey}::${dayKey}`
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(a)
  }

  const groups: AlertGroup[] = []
  for (const [key, list] of map.entries()) {
    // 时间倒序，最新在前
    const sorted = [...list].sort((x, y) => toTs(y.sentAt) - toTs(x.sentAt))
    const latest = sorted[0]
    // P0-B：count 融合后端 occurrenceCount —— 同一条记录本身就代表当天累计触发 N 次
    const occSum = sorted.reduce(
      (acc, x) => acc + Math.max(1, Number(x?.occurrenceCount) || 1),
      0
    )
    groups.push({
      key,
      ruleName: String(latest.ruleName || latest.title || '预警'),
      type: String(latest.type || ''),
      latest,
      alerts: sorted,
      count: occSum,
      // firstSeenAt 优先取后端记录的首见时间（P0-2 引入），退化到最早一条 sentAt
      firstSeenAt: String(latest.firstSeenAt || sorted[sorted.length - 1]?.sentAt || ''),
      lastSeenAt: latest?.lastSeenAt || latest?.sentAt || '',
      ids: sorted.map((x) => String(x._id)),
    })
  }

  // 组间按最近触发时间倒序
  return groups.sort((a, b) => toTs(b.lastSeenAt) - toTs(a.lastSeenAt))
}

/**
 * 统一时间文案:1 小时内显示分钟、24 小时内显示小时、7 天内显示"N天前",
 * 超过 7 天显示具体日期。避免同列表混用 "14小时前" 与 "9月27日" 两种风格。
 */
export function formatGroupTime(value: any, now: number = Date.now()): string {
  const ts = toTs(value)
  if (!ts) return ''
  const diffMin = Math.max(1, Math.round((now - ts) / 60000))
  if (diffMin < 60) return `${diffMin} 分钟前`
  if (diffMin < 1440) return `${Math.round(diffMin / 60)} 小时前`
  if (diffMin < 1440 * 7) return `${Math.floor(diffMin / 1440)} 天前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/**
 * 根据告警类型返回展示用标签文案与色系。
 * 避免所有卡片都被硬编码为“价格倒挂预警”。
 */
export function alertTypeBadge(alert: AlertLike): { text: string; tone: 'red' | 'orange' | 'green' | 'blue' } {
  const metric = String(alert?.basis?.metric || '')
  const type = String(alert?.type || '')
  if (metric === 'competitor_price_below_mine') return { text: '价格倒挂预警', tone: 'red' }
  if (metric === 'competitor_soldout_chance' || type === 'competitor_opportunity') return { text: '满房溢出机会', tone: 'green' }
  if (type === 'sold_out') return { text: '竞对售罄提醒', tone: 'green' }
  if (type === 'stock_low') return { text: '库存紧张提醒', tone: 'orange' }
  if (type === 'price_change') return { text: '价格变动提醒', tone: 'orange' }
  if (type === 'weekend_surge') return { text: '周末涨价提醒', tone: 'orange' }
  return { text: alert?.ruleName || '收益预警', tone: 'blue' }
}
export function groupTimeSummary(group: AlertGroup, now: number = Date.now()): string {
  if (group.count <= 1) return formatGroupTime(group.lastSeenAt, now)
  return `累计 ${group.count} 次 · 最近 ${formatGroupTime(group.lastSeenAt, now)}`
}