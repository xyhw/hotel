# v2.0 采集架构重构：竞对一等公民 —— 设计 spec

日期：2026-09-25
状态：用户已确认方案，待实施
前置：v2 M2（竞争圈对比分析）已完成，compare 接口已就绪

## 背景与问题

v1 采集架构中竞对是"附属品"：
1. 华住系 snapshot.nearby 自带价时，competitor job 整体跳过（`snapshotNearbyHasPrice` 短路）→ 竞对永远无房型数据
2. 补采循环拿到 `nr.data.rooms` 完整房型明细后只提取 minPrice 写 nearby，明细被丢弃 → M2 下钻页 `rooms: []` 根因
3. 未来 7 天每天只采 1 次

## 目标

一次调度 = 一轮"战况采集"：主采成功 → 竞对必采必落库（房型明细 + 逐日序列）→ future7d 每天 2 次。

## 设计

### D1 取消华住短路
`spawnCompetitorJob` 删除 `snapshotNearbyHasPrice` 判定；只要 `competitorHotels` 非空即派生 competitor job。nearby 快照价仍用于立即回填 nearby（实时性），但竞对房型明细必须独立采集。

### D2 竞对落库（upsert）
补采循环内 `nr.ok && nr.data.rooms` 时：
- 归一化 rooms（name/minPrice/stock/status）+ 统计（minPrice/avgPrice/soldOutRate），与主采同口径（抽公共函数 `buildRoomsStats`）
- upsert 键：`userId + hotelId + date`；同日已有则更新（更新价与 rooms，不新增记录）；跨日自然形成走势序列
- 字段：userId/hotelId/providerId/providerHotelId/hotelName(取 nearby 快照名)/date/checkIn/checkOut/rooms/统计/scrapedAt；`raw` 不存

### D3 缓存升级
`_competitorPriceCache` 缓存完整结果（含每家竞对的 rooms 明细），TTL 10 分钟不变。缓存命中路径同样落库（复用缓存的 rooms）。

### D4 失败隔离
单家竞对 fetch 失败：catch、不落库该家、不阻断其他家与 nearby 写回。job 整体失败条件保持"全部无价"。

### D5 future7d 每天 2 次
SystemConfig `future7d.times`（逗号分隔 "HH:MM" 列表，默认 "08:00,16:00"），调度器逐时刻触发；保留 `future7d.enabled/hour/minute` 兼容（hour/minute 存在时并入 times）。当天去重按"日期+时刻"。

### D6 版本 2.0.0
backend / frontend-h5 / admin package.json → 2.0.0；/health 随之显示。

## 边界

- 不改：API 路由、前端、集合/字段名、主采执行器核心、jobType='competitor' 队列结构
- future7d 仍只写主店（竞对未来 7 天留给 M4）
- 上线后对已配竞对的 16 个活跃监控手动触发一轮采集，让竞对序列首日落地

## 数据结论（已核实）

- 库内 WYN*/JJ*/XRH* 前缀为锦江系原生 ID 风格，providerId=jinjiang，采集健康，非脏数据，无需迁移
- 历史无法回补：竞对 rooms/序列从上线日起积累
- 未配竞对的监控（38-16=22 个）无竞对数据，属产品引导问题
