# 竞争圈携程坐标反查 + P1 观测基线 设计

- 日期：2026-10-23
- 状态：已获用户批准（②方案经用户修正拍板：携程本店不做携程候选，竞争圈必须选锦江/华住，坐标反查）
- 关联：HEAD=de6592d（飞书自建应用+双平台推送批次之后）

## 用户拍板的约束（硬边界）

1. **反爬优先**：携程酒店（本店）不做携程候选、不添加携程竞对——竞对采集走锦江/华住通道，携程侧只有本店一个酒店的采集量，反爬面零扩大
2. **竞争圈候选来源 = 锦江 + 华住**，通过本店坐标反查周边店
3. P1 观测指标放 admin web 采集页（H5 后台按需后补）

## ① P1：观测基线 + 失败退避 + 状态时间戳

### 现状（已核实 @de6592d）

- ScrapeJob 埋点已全：`status/errorCode/errorLayer/durationMs/startedAt/finishedAt/retryCount/providerId/jobType/source`，90 天 TTL，队列失败时 `normalizeErrorCode` 落码
- 缺口 1：无聚合展示入口（admin 无统计端点）
- 缺口 2：`durationMs = finishedAt - queuedAt` 含排队等待，非纯采集耗时
- 缺口 3：调度锚点 = 成功快照 `scrapedAt`，失败不推进 → 无退避；`MAX_RETRIES=0`（队列内不重试）
- 缺口 4：**调度入队不检查 CtripSession 状态**（scheduler 无会话门）→ expired 会话照样入队、fail-fast、污染失败率
- 缺口 5：CtripSession 无 `lastVerifiedAt`，`active` 是乐观值

### 设计

1. **统计端点** `GET /api/admin/scrape/stats?days=7&providerId=`
   - 服务函数 `backend/src/services/scrapeStats.mjs`：`buildStatsPipeline()` 纯函数（可无库单测）+ `computeScrapeStats()` 薄封装（DI model，测试注假 aggregate）
   - 聚合维度：按 provider/jobType 的成功率、errorCode 分布、p50/p95 纯采集耗时、每酒店日请求数（对照日配额 500）、失败 TOP 酒店
   - 9999 占位占比与未知房型占比：从 ScrapeRecord 有界采样聚合（防压库；v1 可先出 job 侧指标，record 侧跟随）
   - 聚合在后端进程内跑——绕开本地直连生产库超时问题
   - admin 采集页加「健康度」块
2. **纯采集耗时**：ScrapeJob 加 `scrapeDurationMs`（startedAt→finishedAt），旧 durationMs 保留兼容
3. **失败退避**（只放慢、绝不加快）：
   - MonitorList 加 `scrapeConsecutiveFailures` / `scrapeNextEligibleAt` 持久化字段
   - 队列失败回调：RETRYABLE 白名单码（TIMEOUT/NETWORK/RATE_LIMIT/UPSTREAM_5XX/EMPTY_ROOM_LIST/API_BLOCKED）→ failures++，`nextEligibleAt = now + 复访间隔(4h) × 2^n` 封顶 24h
   - 成功回调：清零
   - 调度 due 判定加 `nextEligibleAt` 门（**仅约束 source=scheduler 入队**；manual/monitor_add 不受退避限制——用户显式操作永远放行）
   - `CTRIP_LOGIN_WALL/CTRIP_NO_SESSION` 不计退避、不重试，直接由入队会话门暂停直至重绑
4. **状态时间戳 + 入队会话门**：
   - CtripSession 加 `lastVerifiedAt` / `lastVerifiedResult`（ok | login_wall | no_session）
   - 采集成功 → verified ok；LOGIN_WALL → login_wall
   - 调度入队前查 `CtripSession(userId)` 非 active → 跳过入队（暂停语义）
   - admin/用户端 probe 展示真实判定时间，替代乐观 active

## ② 携程酒店竞争圈 = 坐标反查锦江/华住

### 根因（已核实）

- 携程联想候选只给 `district('河南-洛阳-…')/city/cityId`，**无坐标** → ctrip 酒店加监控后 `MonitorList.lat/lng = null`
- `searchNearbyCrossBrand` 首行 `lat==null → return []` → **候选必空**（今天携程酒店竞争圈空的总根因，不只是缺 tab）
- `parseRoomListResponse` 当前不提取坐标（详情响应待核实字段名，携程详情页为地图组件大概率携带）
- own 路（searchNearby, providerId=ctrip）天然无能力空转；geo 路显式 `providerIds=['jinjiang','huazhu']` 照常工作：
  - 华住 = 真·坐标 POI 反查（`resolveCityByName` + `searchDicts:[{key:'Poi', value:'lat,lng'}]`）
  - 锦江 = cityCode 城市级候选（锦江 API 无坐标 POI 能力）+ 行内坐标本地 Haversine 算距

### 设计（数据流）

```
联想添加（city/district 已有）
  → MonitorList{city, 锦江cityCode（城市名→AR 码，city-codes.json 查表）}
首次采集成功
  → 详情响应解析坐标 → 回写 MonitorList.lat/lng（仅首次 null 时）
竞争圈编辑器
  → searchNearbyCrossBrand：
      own 路（ctrip）跳过——不打携程
      geo 路 → 华住：坐标 POI 反查（10km）
              锦江：cityCode 城市级候选 + 本地算距 ≤10km 过滤（distance null 保留）
  → dedupe（先到先得）→ normalize → 候选仅含锦江/华住
用户选择
  → validateCompetitorChange（ctrip 本店豁免跨品牌门）→ competitorHotels 落库
主采成功 → 派生 competitor job → 锦江/华住通道采集（零携程增量）
```

### 改动面

1. `ctrip-browser.mjs`：新增详情坐标解析（parseCtripPosition 或等价；实施时核实响应字段）
2. `scrapeService.mjs`（ctrip 采集成功回写）：首次回写 `MonitorList.lat/lng`
3. 城市名→锦江 cityCode 映射工具（city-codes.json 查表，lib 层无 DB 耦合）+ 加监控时落 `cityCode`
4. `geoHotelSearch.mjs`：own 路对无 nearby 能力的 provider 跳过（省无谓调用）；合并结果统一半径过滤
5. `validateCompetitorChange`（四道门 guard）：ctrip 本店豁免 `competitorCrossBrandEnabled`（本集团无候选可圈，否则免费档永远空圈），仅受 competitorLimit + 冷却门
6. H5 `Competitors.vue`：无坐标空态文案「待首次采集完成后可圈选竞争酒店」；tab 修正随 ③
7. 风险与兜底：详情响应若无坐标字段 → 编辑器保持空态 + 文案引导（不做人工坐标录入，除非用户后续点名）

## ③ provider-generic 收口

- `buildGeoHotelSearchResponse` 分组 `{jinjiang, huazhu}` 硬编码 → 按 providerId 动态分组（results 平铺保留，grouped 向后兼容）
- H5 tab 筛选 `providerId !== 'huazhu'`（锦江 tab 混入逻辑）→ 显式 providerId 匹配
- `CROSS_BRAND_PROVIDER_IDS` 保持 `['jinjiang','huazhu']`（候选品牌集，携程不进）
- 套餐门控文案动态化（providerLabel 拼接）

## 实施顺序（TDD，每步全绿再进）

1. P1-a `scrapeStats` 服务（pipeline 纯函数 + computeScrapeStats）+ 测试
2. P1-b admin stats 端点 + admin 健康度 UI
3. P1-c `scrapeDurationMs` 字段 + 写入
4. P1-d 退避字段 + 队列回调 + 调度门 + 测试
5. P1-e CtripSession lastVerifiedAt + 入队会话门 + 测试
6. ②-a 城市码映射工具 + 测试
7. ②-b 详情坐标解析 + 测试
8. ②-c 采集成功回写 lat/lng + 测试
9. ②-d geoHotelSearch own 跳过 + 半径过滤 + 测试
10. ②-e guard 跨品牌豁免 + 测试
11. ②-f H5 空态 + ③ 收口（分组动态化 + tab 修正 + 文案）

## 验收

- 后端全量 `env -u NODE_ENV -u SCRAPE_SEARCH_PROVIDERS node --test test/*.test.mjs` 全绿
- admin/H5 生产构建通过；`backend/public` 静态快照按约定增量同步
- 每个里程碑独立 Conventional Commits；编辑前必先 read 目标文件
