# HotelRadar 技术架构与代码库全景图 (Project Architecture Map)

> 依据 `map-codebase` 规范全量代码库冷分析生成。作为系统长期工程与技术上下文基准文档。

---

## 一、核心技术栈与运行时环境 (Core Stack & Runtime)

### 1.1 模块与包结构 (Monorepo Layout)
项目由四个核心组成部分及共享层构成，无顶级 lerna/pnpm workspace，各子模块独立管理 `package.json`：
- **`backend/` (后端服务与调度核心)**
  - **Runtime & 语言规范**: Node.js `>=18.0.0` (当前宿主运行 v22.22.0), 原生 ES Module (`"type": "module"`), 文件后缀统一为 `.mjs`。
  - **核心框架**: Express 4.18.2。
  - **数据持久化**: Mongoose 8.2.0 (MongoDB), Redis 4.6.13 (支持平滑降级，连接失败时不阻塞 API 核心服务)。
  - **外部集成与网络**: `@wecom/aibot-node-sdk` (1.0.7, 企微长连接 SDK), Axios (1.6.8), Playwright / Playwright-Core (1.58.2, 浏览器兜底采集通道)。
  - **调度与任务**: `node-cron` (3.0.3), 数据库任务队列 (`ScrapeJob`)。
  - **安全与控制**: `jsonwebtoken` (9.0.2), `bcryptjs` (2.4.3), `express-rate-limit` (7.2.0), `helmet` (7.1.0), `joi` (17.12.2)。
- **`frontend-h5/` (移动端用户与管理主控 H5)**
  - **技术框架**: Vue 3.4.38 + Vite 5.4.8 + Pinia 2.1.7 + Vue Router 4.4.5。
  - **UI 库**: Vant 4.9.7, PostCSS + `postcss-pxtorem` (6.0.0, 移动端 rem 自适应)。
  - **语言**: TypeScript (`.ts`) + Vue SFC (`.vue`)。
- **`admin/` (独立 PC 运营管理后台)**
  - **技术框架**: Vue 3.5.29 + Vite 7.3.1 + Pinia 3.0.4 + Vue Router 4.6.4。
  - **UI 库**: Element Plus 2.13.5, `@element-plus/icons-vue`。
  - **语言**: JavaScript / Vue SFC。
- **`shared/` (跨端共享层)**
  - `adminSurfaceCatalog.mjs`: 统一注册 Web 端后台与 H5 端管理后台的路由、权限点与挂载开关，消除前后端权限脱节。

### 1.2 进程编排模型 (PM2 Process Topology)
定义在根目录 `ecosystem.config.json`，运行在宿主机 PM2 守护进程下：
1. **`hotelradar-backend` (PID 监听 3000)**: 主 API、采集任务调度 (`scheduler`)、异步队列消费 (`scrapeQueue`)、告警计算与 Webhook 发送。
2. **`hotelradar-h5` (PID 监听 5173)**: 移动端 H5 界面服务（目前由 vite dev server 运行）。
3. **`hotelradar-admin` (PID 监听 5175)**: PC 端管理后台（目前由 vite dev server 运行）。
4. **`hotelradar-aibot` (无外部端口)**: 独立长连接守护进程 (`src/aibot/start.mjs`)，专门维持与企业微信长连接网关的 WebSocket 长连接，与 `hotelradar-backend` 严格解耦。

---

## 二、系统架构与数据流 (Architecture & Data Flow)

### 2.1 分层架构
系统采用典型分层结构，但兼顾了微内核服务与异步队列管道机制：
```
客户端 (H5 / Admin / 企微客户端)
  │
  ▼
[ 接入层 / 中间件 ] ── Helmet, CORS, Morgan, apiLimiter, authLimiter, authenticate, requireAdmin, requirePermission, opLog
  │
  ▼
[ 路由层 routes/ ] ── 按业务域拆分 (auth, hotels, monitor, reports, alerts, aiAdvice, aibot, admin/*)
  │
  ▼
[ 服务层 services/ ] ── 核心业务逻辑 (scrapeService, alertService, compareService, adviceCore, wecomBotService 等)
  │
  ├─► [ 抓取与管道层 lib/ & scrapeProviders/ ] ── (锦江/华住 H5 API/PC API + 浏览器兜底 + 智能降级冷却)
  ├─► [ 队列与调度层 ] ── (scheduler, scrapeQueue, ScrapeJob, ScrapeRecord)
  ├─► [ 企微交互子系统 aibot/ ] ── (connectionPool, daemon, commandRouter, catalog, outbound)
  │
  ▼
[ 存储与基础设施 ] ── MongoDB (生产端口 27018), Redis, FileSystem, 企微开放平台 WebSocket
```

### 2.2 核心业务数据流

#### (1) 酒店行情采集数据流 (Scrape Pipeline)
1. **触发**: 由 `scheduler.mjs` (每 10 分钟 cron 轮询，结合用户套餐 intervalMs 与安全重访保护 minRevisitMs) 或用户手动立即采集触发。
2. **入队**: 调用 `enqueueScrapeJob` 插入 `ScrapeJob` 集合 (`jobType: 'main'`)。若同店多用户订阅，自动合并为共享主任务。
3. **消费**: `startScrapeQueueConsumer` 轮询并发抓取，路由至具体平台 Provider (`jinjiangProvider.mjs`, `huazhuProvider.mjs`)。
4. **抓取与防封退避**: 通过 `scraper.mjs` 调用对应 HTTP API；如遇限流/验签失败，自动触发阶梯冷却退避 (`persistChannelCooldown`)；若遇酒店空房型 (`EMPTY_ROOM_LIST`)，则仅记录门店无房，不惩罚通道连续冷却。
5. **持久化**: 写入 `ScrapeRecord`，更新 `MonitorList` 基础元数据。
6. **任务派生**: 主采完成后自动派生 `jobType: 'competitor'` (采集对标竞争圈) 与 `jobType: 'future7d'` (未来 7 天远期价格)。
7. **数据播报**: 竞对采集完成后通过 `scrapeReportService.mjs` 提炼价格与竞对涨跌，并根据用户频率配置触发采集播报；若在每日 14:00 之后，联动 `aiDailyReportService.mjs` 输出 AI 决策日报。

#### (2) 预警推算与推送数据流 (Alert & Notification Flow)
1. **指标评估**: `checkAlerts` (主店) 与 `checkCompareAlerts` (竞对) 读取最新 `ScrapeRecord`，计算最低价、波动率、售罄率及竞对超车/倒挂指标。
2. **同日聚合治理**: `recordOrAggregateAlert` 以「用户 + 门店 + 规则 + 竞对门店」为联合键在自然日内去重。首度触发生成 pending 告警（`isNew=true`），同日重现则仅累加 `occurrenceCount`。
3. **双线分流推送**:
   - **通知线 (原生 Webhook)**: 告警推送使用企微群机器人 Webhook，以纯文本 `text` 格式推送，利用 `mentioned_mobile_list` 实现强触达手机号 `@` 提醒。
   - **交互线 (长连接 Agent)**: 交互命令查询与采集数据播报优先走 `AibotBot` 的长连接通道（支持 `markdown_v2` 富文本排版），若未建立长连接则无缝回退到 Webhook 并附带 Web 操作链接。

#### (3) 企微机器人双向交互流 (WeCom Interactive Flow)
1. **连接治理**: `hotelradar-aibot` 启动时通过 `connectionPool.mjs` 与企微建立 WebSocket 连接，每个 BotId 单连接，状态自愈机制（监听 `connected`/`disconnected` 并在被踢断线后 15s 内自动重连）。
2. **命令路由**: 群聊与单聊消息推送到 `onFrame`，进入 `commandRouter.mjs`。
3. **会话模式区分**:
   - **群聊 (Group Chat)**: 基于 `chatid` 查询绑定的 `AibotBinding`，定界到特定酒店，执行单店数据指令（价格、房态、竞对、调价建议、切换门店）。
   - **单聊 (Single Chat)**: 基于 `body.from.userid` 查询 `AibotIdentity` 映射到系统账号，定界到「人」视角，执行跨门店汇总（全部门店概览、告警列表、AI 决策）。支持通过一次性口令 `HR-XXXXXX` 极简配对。

---

## 三、工程约定与规范分析 (Observed Conventions & Gray Areas)

### 3.1 错误处理 (Error Handling)
- **API 路由层**: 广泛采用标准 Express 中间件规范：`try { ... } catch (err) { next(err); }`。
- **全局统一响应**: `errorHandler.mjs` 统一拦截，标准错误输出为 `{ error: err.message || '服务器内部错误' }`，开发环境附加 `stack`。
- **状态码契约**:
  - `400 Bad Request`: 业务参数校验未通过。
  - `401 Unauthorized`: 未登录、Token 过期或用户已被禁用。
  - `403 Forbidden`: 权限不足（角色不符或无细粒度权限点）。
  - `404 Not Found`: 目标资源不存在。
  - `409 Conflict`: 唯一约束冲突（如 BotID 冲突、口令冲突）。
  - `410 Gone`: 已下线能力（如历史微信登录接口）。
  - `429 Too Many Requests`: 触发频控限流。
  - `502 Bad Gateway`: 第三方供应商接口不可用。
- **异步安全与守卫**: 队列消费与定时任务中的网络调用包裹专用超时工具 `withTimeout` 与重试器 `withRetry`；后台异步推送采用 fire-and-forget 附带 `.catch(e => console.error(...))`，确保推送异常绝不倒灌阻断数据落库。

### 3.2 权限与鉴权体系 (Auth & Entitlements)
- **身份认证**: JWT 签名，Bearer 传递。Token 签发密钥优先从进程环境 `JWT_SECRET` 读取。
- **多级权限守卫**:
  - `authenticate`: 验证 Token 并挂载 `req.user`。
  - `requireAdmin`: 管理员身份校验 (`admin` 或 `super_admin`)。
  - `requirePermission(permKey)`: 细粒度权限点拦截。通过 `SystemConfig.admin.rolePermissions` 进行角色权限映射并建立 10 秒内存缓存（支持 `invalidatePermissionCache` 修改即失效）。
  - `requirePlan(...plans)`: 套餐等级鉴权（`free`, `pro`, `enterprise`, `api`）。
- **多租户与组织隔离铁律**:
  - 数据层强制限定 `userId`（禁止无作用域跨用户查询）。
  - 企微机器人组织隔离通过 `UserGroup` 绑定 `botRef` 实现（一机器人限归属一个组织分组，分组外用户不可见不可绑）。

### 3.3 数据库模型与索引管理 (Database & Indexing)
- **自动同步机制**: 在 `src/config/syncIndexes.mjs` 中集中管理核心模型的复合索引与唯一索引，在主进程启动时自动比对补充（克服 Mongoose `autoIndex` 仅在初次建表生效的缺陷）。
- **复合索引重点**:
  - `ScrapeJob`: `{ status: 1, providerId: 1, priority: -1, queuedAt: 1 }` (队列高吞吐提取)
  - `ScrapeRecord`: `{ userId: 1, hotelId: 1, date: 1 }`, TTL 索引 `scrapedAt: 365天`
  - `Alert`: `{ userId: 1, hotelId: 1, ruleId: 1, sentAt: -1 }`
  - `AibotIdentity`: `{ botRef: 1, wecomUserid: 1 }` (带条件部分索引 `status: 'active'`)
  - `UserGroup`: `{ name: 1 }` (unique), `{ botRef: 1 }` (unique sparse)

### 3.4 可观测性 (Observability)
- **操作日志**: `OperationLog` 记录核心业务操作（用户修改、权限调整、告警触发、播报外发）。
- **通信与连接追踪**: `AibotBot` 记录 `lastConnectedAt` 与 `lastError`；`AibotBinding` 记录 `lastMsgAt` 与 `lastError`（外发失败时即时回写，前端能直观呈现红色通道失效告警）。
- **服务健康探测**: `GET /api/health` 暴露系统环境、当前版本、运行状态与时间戳。

### 3.5 测试体系与回归验证 (Testing Strategy)
- **原生运行器**: 后端与前端均采用 Node.js 原生轻量化 `node:test` + `node:assert/strict`，不引入庞大冗余的 Jest/Mocha。
- **隔离约定**:
  - 后端测试 (`backend/test/*.test.mjs`, 共 61 个测试套件) 全量回归时必须显式指定串行参数 `--test-concurrency=1`，防止内存数据库与开发数据库端口竞争产生假失败。
  - 前端测试 (`frontend-h5/tests/*.test.mjs`, 共 20 个测试套件) 采用“源码断言契约测试”，直接解析 Vue SFC 与 TypeScript 服务定义，实现毫秒级页面与契约守卫验证。

---

## 四、规划重点与待解决债务 (Signals & Active Considerations)

### 4.1 部署架构与域名分歧 (Hotspot: Deployment Split)
1. **H5 前端生产化未完成**:
   - `ecosystem.config.json` 中 `hotelradar-h5` 目前仍以 Vite 开发服务器形态运行 (`--host 0.0.0.0 --port 5173`)。
   - 生产环境构建产物已同步到 `backend/public/`，但公网通过端口直连未经过正式 Nginx 生产反代。
2. **域名反向代理与 HTTPS 证书未闭环**:
   - 域名 `hotelclaw.zhuojing.cc` DNS 已解析到本机公网 IP `42.193.222.141`，但 80/443 Nginx 尚未配置指向 `backend:3000` 或静态托管目录，HTTPS 暂不可达。
   - `H5_BASE_URL` 当前临时配置为 `http://42.193.222.141:5173`，正式投产后需统一收敛为标准域名。

### 4.2 本地工作区与临时文件 (Repository Hygiene)
- `backend/data/city-codes.json` 作为动态抓取城市字典存在持续增量修改，已被确立为不提交项。
- 根目录存在历史分析残余目录 `.pi/` 与 `yaduo/`，需在版本发布中隔离或加入 `.gitignore`。
- 本机磁盘根分区使用率已达 80%（剩余约 13GB），日志轮转 (`pm2-logrotate`) 与历史快照需定期清理。
