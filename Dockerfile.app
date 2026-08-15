# syntax=docker/dockerfile:1

# ---------- build frontend (H5) ----------
# frontend-h5 通过 ../../../shared 引用仓库根 shared/，构建上下文必须保持该相对路径
FROM node:22-alpine AS frontend-builder
WORKDIR /build
COPY shared ./shared
COPY frontend-h5/package*.json ./frontend-h5/
WORKDIR /build/frontend-h5
RUN npm ci
COPY frontend-h5/ ./
RUN npm run build

# ---------- install backend deps ----------
FROM node:22-alpine AS backend-deps
WORKDIR /build/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev

# ---------- runtime ----------
FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache curl \
  && mkdir -p data/exports data/reports

ENV NODE_ENV=production
ENV PORT=3000

# backend runtime files
COPY --from=backend-deps /build/backend/node_modules ./node_modules
COPY backend/src ./src
COPY backend/package*.json ./
# 城市代码本地缓存（缺失时仍可回源抓取，但镜像内预置可减少冷启动依赖）
COPY backend/data/city-codes.json ./data/city-codes.json

# frontend static files served by backend/src/app.mjs (../public)
COPY --from=frontend-builder /build/frontend-h5/dist ./public

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=5 \
  CMD curl -fsS http://127.0.0.1:3000/health || exit 1

CMD ["node", "src/app.mjs"]
