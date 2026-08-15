# 公众号配置指南

## 已完成的工作

### 后端
- ✅ 创建 `backend/src/services/wechatMpService.mjs` 公众号服务模块
- ✅ 创建 `backend/src/routes/wechat.mjs` 公众号路由
- ✅ 在 `app.mjs` 注册 wechat 路由
- ✅ 更新 `.env` 配置文件

### 前端
- ✅ 创建 `frontend-h5/src/pages/AuthCallback.vue` 授权回调页面
- ✅ 在路由中注册 `/auth/callback` 路径
- ✅ 在登录页添加"微信登录"按钮
- ✅ 构建验证通过

---

## 接下来需要你做的配置

### 1. 公众号测试号后台配置

访问：https://mp.weixin.qq.com/debug/cgi-bin/sandbox?t=sandbox/login

#### 1.1 网页授权域名配置

在「测试号管理」页面找到「JS接口安全域名」和「网页授权域名」：

```
域名：hotelclaw.zhuojing.cc
```

#### 1.2 服务器配置（可选，用于接收事件）

在「接口配置信息」：

```
URL：https://hotelclaw.zhuojing.cc/api/wechat/mp/server
Token：hotelradar_token
```

### 2. 申请模板消息

在测试号页面，找到「模板消息测试号」：

#### 常用模板

| 模板用途 | 标题示例 | 关键词 |
|---|---|---|
| 价格预警 | 价格变动提醒 | 酒店名称、价格变动、时间 |
| 库存预警 | 库存预警通知 | 房型、剩余库存、时间 |
| 日报通知 | 数据报告通知 | 酒店名称、价格范围、日期 |

申请后，将模板 ID 更新到 `.env`：

```env
WX_MP_TEMPLATE_PRICE=模板ID
WX_MP_TEMPLATE_STOCK=模板ID
WX_MP_TEMPLATE_REPORT=模板ID
```

### 3. 前端环境变量

在 `frontend-h5/.env` 或 `.env.production` 添加：

```env
VITE_WX_MP_APPID=wxc57dc7e68843211b
VITE_H5_BASE_URL=https://hotelclaw.zhuojing.cc
```

### 4. 重启服务

```bash
# 重启后端
pm2 restart hotelradar-backend

# 如果有前端服务
pm2 restart hotelradar-h5
```

---

## 测试流程

### 测试微信登录

1. 在微信中打开：`https://hotelclaw.zhuojing.cc/login`
2. 点击「微信登录」按钮
3. 应该跳转到微信授权页面（静默授权，直接跳回）
4. 回跳后显示「登录成功」，跳转到首页

### 测试接口

```bash
# 测试获取公众号配置
curl https://hotelclaw.zhuojing.cc/api/wechat/mp/config

# 测试获取授权 URL
curl https://hotelclaw.zhuojing.cc/api/wechat/mp/oauth-url
```

---

## API 说明

### 已实现的接口

| 接口 | 方法 | 说明 |
|---|---|---|
| `/api/wechat/mp/config` | GET | 获取公众号配置 |
| `/api/wechat/mp/oauth-url` | GET | 获取授权 URL |
| `/api/wechat/mp/callback` | GET | 授权回调（自动处理） |
| `/api/wechat/mp/server` | GET | 服务器验证 |
| `/api/wechat/mp/server` | POST | 接收消息/事件 |

---

## 常见问题

### Q: 授权后报 redirect_uri 参数错误

A: 检查公众号后台是否配置了网页授权域名 `hotelclaw.zhuojing.cc`

### Q: 授权后报 code been used

A: 授权 code 只能使用一次，刷新页面不会重新授权

### Q: 用户信息获取不到

A: 静默授权（snsapi_base）只能获取 openid，无法获取昵称头像。如需要请改用 snsapi_userinfo

---

## 文件清单

### 新增文件
```
backend/src/services/wechatMpService.mjs
backend/src/routes/wechat.mjs
frontend-h5/src/pages/AuthCallback.vue
```

### 修改文件
```
backend/src/app.mjs（注册路由）
backend/.env（环境变量）
frontend-h5/src/router/index.ts（路由）
frontend-h5/src/pages/Login.vue（微信登录按钮）
frontend-h5/.env（前端环境变量）
```