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

## 四、文档

| 文档 | 路径 |
|---|---|
| 目录与边界 | `/README.md` |
| API | `docs/API_GUIDE.md` |
| Admin/H5 对齐 | `docs/admin-h5-alignment.md` |
| 公众号配置 | `docs/MP_SETUP_GUIDE.md` |
| 归档恢复 | `_archive/2026-08-03-workspace-cleanup/MANIFEST.md` |
