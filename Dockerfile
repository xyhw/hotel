FROM node:22-alpine

WORKDIR /app

# 安装 wget（用于健康检查）
RUN apk add --no-cache wget \
  && mkdir -p data/exports data/reports

# 复制 package 文件
COPY backend/package*.json ./

# 安装生产依赖
RUN npm ci --omit=dev

# 复制后端源码
COPY backend/src ./src

# 城市代码本地缓存（backend/src/utils/city-codes.mjs → ../../data/city-codes.json）
COPY backend/data/city-codes.json ./data/city-codes.json

# 创建非 root 用户
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 && \
    chown -R nodejs:nodejs /app

# 切换用户
USER nodejs

# 暴露端口
EXPOSE 3000

# 健康检查
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

# 启动命令
CMD ["node", "src/app.mjs"]
