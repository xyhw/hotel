# Admin / H5 管理面对齐矩阵

当前以 `admin` 为桌面管理基线，`frontend-h5` 作为移动管理面跟随同一套接口和业务规则演进。

`admin` 现已把原先 `系统设置` 中的多领域 tab 拆为独立页面：

- 套餐权益
- 采集与调度
- AI 配置
- 邮件中心
- 系统设置（仅保留基础配置）

| 模块 | admin | frontend-h5 | 说明 |
| --- | --- | --- | --- |
| 用户管理 | `Users.vue` | `AdminUsers.vue` | 复用同一组 `/api/admin/users*` 接口 |
| 用户组权限 | admin 复用权限接口 | `AdminGroups.vue` | 复用 `/api/admin/permissions*`，H5 维护固定角色组权限 |
| 套餐权益 | 后端已支持 | `AdminPlans.vue` | H5 当前可维护套餐权益 |
| 酒店监控 | `Hotels.vue` | `AdminMonitors.vue` | 复用 `/api/admin/monitors*` |
| 订单管理 | `Orders.vue` | `AdminOrders.vue` | 支持状态流转 |
| 采集中心 | `Scrape.vue` | `AdminScrape.vue` | 支持统计、任务列表、手动跑一轮 |
| 日志中心 | `Logs.vue` | `AdminLogs.vue` | 支持服务日志与操作日志 |
| 系统设置 | `Settings.vue` | `AdminSettings.vue` | H5 先承接基础配置、未来7天采集和系统摘要 |

H5 `/admin` 仅作为导航入口页，不单独算作业务模块。

## 对齐规则

- 相同业务实体必须复用同一后端接口与字段语义
- H5 可做交互压缩，但不允许分叉业务规则
- 后端新增管理能力时，优先进入 `admin`，随后同步到 H5 对齐矩阵
- 微信小程序已冻结并迁入 `_archive/.../frozen-frontend/`，不纳入该矩阵
- 当前 H5 暂不展示预警管理、采集与调度、AI 配置、邮件中心等后台模块
