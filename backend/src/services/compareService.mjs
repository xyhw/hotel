// src/services/compareService.mjs - 竞争圈对比聚合：纯函数层（无 IO）
// 输入均来自主店 ScrapeRecord 序列（nearby 竞对快照 + rooms 房型明细）与竞对独立 ScrapeRecord。

// 价格对比矩阵：我 + 竞对按价格升序排名，价差相对我方计算（±绝对值 / ±百分比）
// v2 M4 运行时验证发现：同一 hotelId 的 ScrapeRecord 存在两种形态——
// 主采形态（nearby/futurePrices 字段存在，由主采流程落库）与竞对形态
// （由竞对补采同日 upsert，天然不带 nearby/futurePrices）。
// 当一家酒店既是我方主监控店、又是我方另一家店的竞对时，竞对形态记录
// 会在读侧抢先（scrapedAt 更新）。isMainFormRecord 用于读侧选基座记录时排除竞对形态。
export function isMainFormRecord(record) {
  if (!record || typeof record !== 'object') return false;
  // 判定规则（任一成立即主形态）：nearby 非空 / futurePrices 非空 / 带 raw 原始响应。
  // 空数组不算：竞对补采 upsert 的 $setOnInsert 会留下 futurePrices:[]，首采部分失败也留空 nearby——
  // 只有实质内容（或主采必带的 raw）才能证明主采完整落库。
  const hasNearby = Array.isArray(record.nearby) && record.nearby.length > 0;
  const hasFuture = Array.isArray(record.futurePrices) && record.futurePrices.length > 0;
  const hasRaw = record.raw !== undefined && record.raw !== null;
  return hasNearby || hasFuture || hasRaw;
}

export function buildPriceCompareMatrix(my, competitors) {
  const myPrice = Number(my?.minPrice) > 0 ? Number(my.minPrice) : null
  const rows = []
  for (const c of competitors || []) {
    const price = Number(c?.minPrice) > 0 ? Number(c.minPrice) : null
    rows.push({
      hotelId: String(c.hotelId || ''),
      hotelName: c.hotelName || c.name || '',
      minPrice: price,
      isMine: false,
      gap: myPrice && price
        ? { abs: Math.round((price - myPrice) * 10) / 10, pct: Math.round(((price - myPrice) / myPrice) * 1000) / 10 }
        : null,
    })
  }
  rows.push({ hotelId: '', hotelName: '我的酒店', minPrice: myPrice, isMine: true, gap: null })
  // 排名：仅对有价的行按价格升序；无价行保留在末尾（不参与排名）
  const priced = rows.filter(r => r.minPrice != null).sort((a, b) => a.minPrice - b.minPrice)
  priced.forEach((r, i) => { r.rank = i + 1 })
  const unpriced = rows.filter(r => r.minPrice == null)
  return [...priced, ...unpriced]
}

// 竞对动态流：相邻两次采集的竞对价格变化超过噪声阈值即为调价事件，最新在前
export function buildCompetitorEvents(nearbyHistory, options = {}) {
  const noise = Number(options.noiseThreshold) || 1
  const events = []
  const lastSeen = new Map() // hotelId -> price
  for (const snap of (nearbyHistory || [])) {
    for (const n of (snap.nearby || [])) {
      const id = String(n.hotelId || n.name || '')
      const price = Number(n.minPrice) > 0 ? Number(n.minPrice) : null
      if (!id || price == null) continue
      const prev = lastSeen.get(id)
      if (prev != null && Math.abs(price - prev) >= noise) {
        events.push({
          hotelId: id, hotelName: n.name || '', scrapedAt: snap.scrapedAt,
          from: prev, to: price, diff: price - prev,
        })
      }
      lastSeen.set(id, price)
    }
  }
  return events.reverse() // 最新在前
}

// 竞对价格序列：从主店各次采集的 nearby 快照推导逐竞对时间线（时间升序）
export function buildCompetitorSeries(nearbyHistory) {
  const series = new Map()
  for (const snap of (nearbyHistory || [])) {
    for (const n of (snap.nearby || [])) {
      const id = String(n.hotelId || n.name || '')
      const price = Number(n.minPrice) > 0 ? Number(n.minPrice) : null
      if (!id || price == null) continue
      if (!series.has(id)) series.set(id, [])
      series.get(id).push({ date: snap.date, price })
    }
  }
  return series
}

// 对标房型匹配：同名精确 → 名称包含（双向）→ 对方最低价房型兜底
export function matchCounterpartRoom(_myRooms, compRooms, myRoomName) {
  const list = Array.isArray(compRooms) ? compRooms.filter(r => Number(r.minPrice) > 0) : []
  if (!list.length) return null
  // 1) 同名精确
  const exact = list.find(r => String(r.name).trim() === String(myRoomName).trim())
  if (exact) return exact
  // 2) 名称包含（双向）
  const contains = list.find(r =>
    String(r.name).includes(String(myRoomName)) || String(myRoomName).includes(String(r.name)))
  if (contains) return contains
  // 3) 兜底：对方最低价房型
  return list.reduce((min, r) => (Number(r.minPrice) < Number(min.minPrice) ? r : min))
}

// 日聚合：同日多采集点取均价（scraperecords 一天 30+ 条，溢价/走势计算前必需）
export function aggregateDaily(records) {
  const byDate = new Map();
  for (const r of (records || [])) {
    const date = String(r?.date || '');
    const price = Number(r?.minPrice) > 0 ? Number(r.minPrice) : null;
    if (!date || price == null) continue;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(price);
  }
  return Array.from(byDate.entries())
    .map(([date, prices]) => ({ date, avgPrice: Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

// 周末溢价系数：周末日均均价 vs 平日日均均价的偏离百分比（严格门槛，数据不足 sufficient=false）
// 决策 Q1：不做降级显示，不足一律「数据积累中」，数据攒够自动亮出
export function buildWeekendPremium(dailyAgg = [], options = {}) {
  const weekendMin = Number(options.weekendMinSamples) || 8;
  const weekdayMin = Number(options.weekdayMinSamples) || 16;
  const seen = new Set(); // 同日重复只计一次
  const weekend = [];
  const weekday = [];
  for (const d of (dailyAgg || [])) {
    const date = String(d?.date || '');
    const price = Number(d?.avgPrice) > 0 ? Number(d.avgPrice) : null;
    if (!date || price == null || seen.has(date)) continue;
    seen.add(date);
    // 与 adviceCore extractSignalsFromFuturePrices 同口径：day 0/6 为周末
    const dow = new Date(`${date}T12:00:00`).getDay();
    if (dow === 0 || dow === 6) weekend.push(price);
    else weekday.push(price);
  }
  const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
  const weekendAvg = avg(weekend);
  const weekdayAvg = avg(weekday);
  const premiumPct = weekdayAvg > 0
    ? Math.round(((weekendAvg - weekdayAvg) / weekdayAvg) * 1000) / 10
    : null;
  return {
    weekendAvg,
    weekdayAvg,
    premiumPct,
    weekendSamples: weekend.length,
    weekdaySamples: weekday.length,
    sufficient: weekend.length >= weekendMin && weekday.length >= weekdayMin,
  };
}

// 价差走势：共同采集日对齐，gap = 竞对 - 我（负 = 对方更便宜）；带周末推演（依赖溢价 sufficient）
export function buildGapTrend(mySeries = [], compSeries = [], options = {}) {
  const windowDays = Number(options.windowDays) > 0 ? Number(options.windowDays) : 7;
  const minCommon = Number(options.minCommonDays) > 0 ? Number(options.minCommonDays) : 4;
  const myMap = new Map();
  for (const p of (mySeries || [])) {
    const date = String(p?.date || '');
    const price = Number(p?.price) > 0 ? Number(p.price) : null;
    if (date && price != null && !myMap.has(date)) myMap.set(date, price);
  }
  const points = [];
  const seen = new Set();
  for (const p of (compSeries || [])) {
    const date = String(p?.date || '');
    const price = Number(p?.price) > 0 ? Number(p.price) : null;
    if (!date || price == null || seen.has(date)) continue;
    seen.add(date);
    const myPrice = myMap.get(date);
    if (myPrice == null) continue; // 仅取双方都有价的共同采集日
    points.push({ date, gap: Math.round((price - myPrice) * 10) / 10, compPrice: price, myPrice });
  }
  points.sort((a, b) => (a.date < b.date ? -1 : 1));
  const series = points.slice(-windowDays);
  const latest = series.length ? series[series.length - 1].gap : null;
  // 周末推演：按双方溢价系数差修正当前价差；溢价 insufficient 时不得推演（返回 null）
  let projectedWeekendGap = null;
  const premium = options.weekendPremium || null;
  if (premium?.sufficient && latest != null && series.length) {
    const last = series[series.length - 1];
    const premiumDiffPct = Number(premium.compPremiumPct ?? 0) - Number(premium.myPremiumPct ?? 0);
    projectedWeekendGap = Math.round((last.gap + (premiumDiffPct / 100) * last.myPrice) * 10) / 10;
  }
  return { series, latest, days: series.length, sufficient: points.length >= minCommon, projectedWeekendGap };
}

// 库存/满房率对比：各家 soldOutRate + 机会标记（口径与 M3 buildCompareAlertSignals 一致）
export function buildStockCompare(myLatest, compRecords = [], options = {}) {
  const soldOutThreshold = Number(options.soldOutThreshold) > 0 ? Number(options.soldOutThreshold) : 80;
  const rows = [];
  const mySoldOut = myLatest?.soldOutRate == null ? null : (Number.isFinite(Number(myLatest.soldOutRate)) ? Number(myLatest.soldOutRate) : null);
  const myPrice = Number(myLatest?.minPrice) > 0 ? Number(myLatest.minPrice) : null;
  rows.push({
    hotelId: '',
    hotelName: myLatest?.hotelName || '我的酒店',
    soldOutRate: mySoldOut,
    isMine: true,
    opportunity: false,
  });
  for (const c of (compRecords || [])) {
    const soldOut = c?.soldOutRate == null ? null : (Number.isFinite(Number(c.soldOutRate)) ? Number(c.soldOutRate) : null);
    const compPrice = Number(c?.minPrice) > 0 ? Number(c.minPrice) : null;
    const opportunity = soldOut != null && soldOut >= soldOutThreshold && myPrice != null && compPrice != null && myPrice < compPrice;
    rows.push({
      hotelId: String(c?.hotelId || ''),
      hotelName: c?.hotelName || c?.name || '',
      soldOutRate: soldOut,
      isMine: false,
      opportunity,
    });
  }
  return { rows };
}

export function buildCompetitorAlertSignals(currentNearby = [], previousNearby = [], currentRecords = [], previousRecords = []) {
  const previousPrices = new Map(previousNearby.filter((n) => n?.name && Number(n.minPrice) > 0).map((n) => [n.name, Number(n.minPrice)]));
  const previousStock = new Map(previousRecords.filter((r) => r?.name && r.soldOutRate != null && Number.isFinite(Number(r.soldOutRate))).map((r) => [r.name, Number(r.soldOutRate)]));
  const currentStock = new Map(currentRecords.filter((r) => r?.name && r.soldOutRate != null && Number.isFinite(Number(r.soldOutRate))).map((r) => [r.name, Number(r.soldOutRate)]));
  return currentNearby.filter((n) => n?.name && Number(n.minPrice) > 0).map((n) => {
    const oldPrice = previousPrices.get(n.name);
    const oldSoldOutRate = previousStock.get(n.name);
    const soldOutRate = currentStock.get(n.name);
    return {
      name: n.name,
      hotelId: String(n.hotelId || n.providerHotelId || ''),
      currentPrice: Number(n.minPrice),
      previousPrice: oldPrice ?? null,
      priceDiff: oldPrice == null ? null : Number(n.minPrice) - oldPrice,
      soldOutRate: soldOutRate ?? null,
      previousSoldOutRate: oldSoldOutRate ?? null,
      stockReleased: oldSoldOutRate != null && soldOutRate != null && oldSoldOutRate >= 70 && soldOutRate <= 40,
    };
  });
}

// 对比预警信号：逐竞对取对标房型，算价差与我方机会（无 IO，供单测）

// myLatest: 主店最新记录（minPrice + rooms）；compRecords: 竞对独立 ScrapeRecord 列表
export function buildCompareAlertSignals(myLatest, compRecords, _options = {}) {
  const myRooms = Array.isArray(myLatest?.rooms) ? myLatest.rooms.filter(r => Number(r.minPrice) > 0) : []
  if (!myRooms.length || !Array.isArray(compRecords) || !compRecords.length) return []
  const myCheapest = myRooms.reduce((min, r) => (Number(r.minPrice) < Number(min.minPrice) ? r : min))
  const signals = []
  for (const c of compRecords) {
    const compRooms = Array.isArray(c?.rooms) ? c.rooms.filter(r => Number(r.minPrice) > 0) : []
    if (!compRooms.length) continue
    // 对标房型：对方房型名匹配我的最低价房型；匹配失败则用我的最低价房型名兜底取对方最低价
    const counterpart = matchCounterpartRoom(myRooms, compRooms, myCheapest.name) || compRooms.reduce((min, r) => (Number(r.minPrice) < Number(min.minPrice) ? r : min))
    const compPrice = Number(counterpart.minPrice)
    // 我方对标价：优先同名房型，否则最低价
    const mine = myRooms.find(r => String(r.name).trim() === String(counterpart.name).trim()) || myCheapest
    const myPrice = Number(mine.minPrice)
    const gapPct = myPrice > 0 ? Math.round(((compPrice - myPrice) / myPrice) * 1000) / 10 : 0
    signals.push({
      competitorHotelId: String(c.hotelId || ''),
      competitorName: c.hotelName || c.name || '',
      roomName: counterpart.name || '',
      myPrice,
      compPrice,
      gapPct, // 负数 = 对方更便宜
      soldOutRate: Number.isFinite(Number(c.soldOutRate)) ? Number(c.soldOutRate) : null,
    })
  }
  return signals
}
