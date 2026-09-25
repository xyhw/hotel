// src/services/compareService.mjs - 竞争圈对比聚合：纯函数层（无 IO）
// 输入均来自主店 ScrapeRecord 序列（nearby 竞对快照 + rooms 房型明细）与竞对独立 ScrapeRecord。

// 价格对比矩阵：我 + 竞对按价格升序排名，价差相对我方计算（±绝对值 / ±百分比）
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
