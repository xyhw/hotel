# HotelRadar 生产 RUNBOOK

更新时间：2026-09-24

> 主目录仅为生产交付树：`backend` / `admin` / `frontend-h5` / `shared`。  
> 开发说明、冻结小程序、旧 compose 均在 `_archive/`。

## 端口

| 服务 | 端口 |
|---|---|
| backend API | `3000` |
| Mongo（宿主直启容器，host 网络） | `27018`（mongod 直接监听宿主端口，无端口映射；容器内 `27017` 不通） |
| admin 预览（可选） | `5175` |
| H5 预览（可选） | `5173` |

## 一、Docker 最小生产（推荐）

```bash
cd /home/bttme/hotelradar-v1.01
cp .env.example .env   # 修改 JWT_SECRET 等
docker compose -f docker-compose.yml up -d --build
```

检查：

```bash
curl -s http://127.0.0.1:3000/health
curl -s http://127.0.0.1:3000/api/health
docker compose -f docker-compose.yml ps
```

说明：
- 编排文件：`docker-compose.yml`（原 `prod.min`）
- 镜像：`Dockerfile.app`（backend + 构建后的 H5 静态资源）
- 单实例可 `ENABLE_SCHEDULER=true`；多实例时只允许一个开调度

## 二、非 Docker 进程方式

```bash
# Mongo 需已可用（例如 27018）
cd /home/bttme/hotelradar-v1.01/backend
npm ci --omit=dev
npm start

# 可选：PM2 托管三应用（backend / H5 / admin；NODE_ENV=production）
cd /home/bttme/hotelradar-v1.01
# 请确保 JWT_SECRET 等已在环境或 .env 中配置
pm2 startOrReload ecosystem.config.json
```

H5 / Admin 生产静态资源：
```bash
cd frontend-h5 && npm ci && npm run build
# 一体化非 Docker 时，可将 H5 产物放到 backend/public 由 API 托管：
#   rm -rf backend/public && cp -a frontend-h5/dist backend/public
cd ../admin && npm ci && npm run build
```
`Dockerfile.app` 已包含 H5；Admin 通常单独 Nginx/静态托管。  
`ecosystem.config.json` 托管三应用：backend、H5、Admin（H5/Admin 为 Vite dev server 预览）。  
当前生产 Mongo 为手工直启的 host 网络容器（`mongod --port 27018 --replSet rs0`），与 compose 文件中的端口映射写法不同，勿照搬 compose 重启。

## 三、验收

```bash
bash ops/scripts/smoke.sh
cd backend && npm test
```

## 三·五、v2 M4/M5 运行事实（2026-09）

- **竞争圈高级对比门控**：`GET /api/monitor/compare` 按套餐字段 `premiumCompareEnabled` 剥离 `weekendPremium/gapTrends/stockCompare`（free 无这三字段）；admin 端 `PATCH /api/admin/plans/:code` 可调双开关（`compareAnalyticsEnabled`/`premiumCompareEnabled`）
- **溢价严格门槛**：周末样本≥8 且平日样本≥16 才亮出溢价对比；不足一律「数据积累中」，不推演周末价差
- **双身份记录容错**：同一 hotelId 的 ScrapeRecord 分主采形态（nearby 非空 / futurePrices 非空 / 带 raw）与竞对补采形态（同日 upsert、双字段空数组）。用户侧（monitor compare、aiAdvice 基座与 compareData）与 admin 侧（/admin/monitors 聚合、detail latestRecord）均已按 `isMainFormRecord` 语义容错；compare 装配层排除竞对形态时打 `COMPETITOR_FORM` 日志
- **序列口径**：compare 序列按日均价（一天 30+ 采集点聚一天一点），窗口为近 30 个采集日（date $in 查询，勿用 limit(N条)）
- **Redis**：生产 `REDIS_DISABLED=true`，compare 缓存与积分等缓存静默降级为直查（改 .env 需重启，无需改代码）
- **admin Dashboard**：集团拆分表含采集健康列（成功率/失败/僵尸/均耗/topErrors）；华住渠道近年成功率约 4 成属已知状况，排查入口见 Scrape 页失败任务列表
- **测试基座**：`backend/test/v2M5M6AdminCleanup.test.mjs` 锁定 admin 聚合容错、health 渲染、死页清扫、admin 统一认证门槛四类契约
- **华住 42.6% 成功率事故复盘（2026-09-26 已修复）**：根因是 api-smoke 测试历史泄漏的 `huazhu:HZTEST-*` 假 ID 监控残留生产库，被 scheduler 持续调度→每轮 `empty_room_list`→`consecutiveFailures>=3` 触发通道级冷却→冷却期内真实华住酒店全部 `CHANNEL_COOLDOWN` 失败。三层修复：① `backend/purge-test-data.mjs` 清理 1292 条测试数据（用户 186→26 真实值）；② api-smoke 改连独立库 `hotelradar_test`（用后即焚）；③ `scrapeQueue.mjs` 统一 `TEST_HOTEL_ID_PATTERN`（含 `huazhu:HZTEST-`）入队护栏 + `scraper.mjs` 空房型（`kind:'empty'`）豁免通道冷却。修复后华住 9/9 全成功。注意：Dashboard 健康列「今日成功率」是全日光环，事故日当天会继续显示低值至次日
- **测试数据治理**：`backend/test/testDataIsolation.test.mjs` 锁定 api-smoke 隔离与测试形态跳过契约；测试库范式：独立库 + before/after dropDatabase

## 三·六、告警推送通道（2026-09-27 起）

- **通道形态**：企业微信群机器人 webhook（`POST https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<uuid>`）。绑定粒度是「群」不是「人/企业」：用户在自己企微群里加机器人拿 webhook，粘到 H5 设置页即完成绑定，跨组织天然支持
- **配置路径**：H5 设置页「告警通知」→ 粘贴 webhook → 「保存并验证」自动发测试消息，群内亲见才算成功。支持可选 @ 提醒手机号（逗号分隔，最多 3 个）
- **频率硬限**：每机器人 20 条/分钟（官方限制）；backend `wecomBotService.mjs` 内建同额度进程内限流，超限返回 `rate_limited` 不真发。告警量大的用户建议多建机器人分摊
- **错误分类**：`errcode 9499/9300 → invalid_key`（群删机器人/重置 webhook）；`HTTP 450/errcode 45002/45009 → rate_limited`；其余非零 errcode → api_error；网络异常 → network_error。均回写 `Alert.pushError`，key 失效不自动解绑（用户自查）
- **key 管理约定**：webhook key 等同密码（泄漏即可向该群发消息）。当前本地部署阶段入库不加密、API 输出一律脱敏（`maskWecomBotKey`）；⚠️ 生产公网部署前必须补加密存储（RUNBOOK 待办）
- **通道共存**：`pushChannel=null` 走旧微信公众号模板通道（模板 ID 未配置时 skipped，保留兼容）；`pushChannel='wecom_bot'` 走企微机器人。解绑 key 自动把通道回落 null

## 四、文档

| 文档 | 路径 |
|---|---|
| 目录与边界 | `/README.md` |
| API | `docs/API_GUIDE.md` |
| Admin/H5 对齐 | `docs/admin-h5-alignment.md` |
| 公众号配置 | `docs/MP_SETUP_GUIDE.md` |
| 归档恢复 | `_archive/2026-08-03-workspace-cleanup/MANIFEST.md` |
