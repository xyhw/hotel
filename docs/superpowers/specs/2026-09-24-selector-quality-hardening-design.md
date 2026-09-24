# 酒店选择器质量加固设计

日期：2026-09-24  
状态：已获用户批准  
前置实现：`64501d8..f9ffb44`  
明确排除：`backend/public` 旧静态构建产物

## 目标

修复质量审查确认的 7 项问题，确保首页统计正确、多酒店快速切换不串数据、竞争圈刷新失败不破坏缓存、移动端弹层和可访问性符合要求，并补齐 API 文档。

## 1. 首页预警统计

`getAlertSummary()` 返回后，将 `unreadCount`、`pendingCount` 数值归一化并写入 `alertSummary.value`。请求失败沿用 `{ unreadCount: 0, pendingCount: 0 }` 降级，不阻塞驾驶舱。

## 2. 首页详情请求竞态

现有酒店 ID 校验不足以覆盖 A→B→A。新增单调递增 `detailRequestSeq`：每次请求递增并捕获本次序号；响应写入前同时校验序号仍为最新、酒店 ID 仍为当前。旧请求不得修改 `currentDetail`，旧请求失败也不得清空新请求结果。

## 3. 竞争圈编辑器竞态

新增 `editorRequestSeq`，覆盖打开酒店和手动刷新两类请求。仅最新请求可以更新 `currentMonitor`、候选、选中项、弹层状态和 loading。旧请求的 `finally` 不得提前关闭最新请求的 loading。

## 4. 候选刷新失败保留缓存

后端手动刷新时不再把 `searchNearby` 异常转换为空数组。刷新异常返回 502：

```json
{ "error": "候选酒店刷新失败，请稍后重试" }
```

异常路径不覆盖、不持久化已有 `nearbyCandidates`，不伪造 `nearbySource=live`。搜索成功但真实返回空数组仍按真实结果处理。

## 5. 竞争圈弹层安全区

`popup-wrap` 底部间距使用：

```css
padding: 16px 16px calc(16px + env(safe-area-inset-bottom));
```

避免底部操作区被设备 Home Indicator 遮挡。

## 6. 调整竞争圈入口语义

将可点击 `span` 改为 `button type="button"`，保留原视觉，移除默认边框/背景，并提供可聚焦、可键盘激活的原生按钮语义。

## 7. API 文档 providerId

搜索 URL 补充必填 `providerId=jinjiang|huazhu`；添加酒店 Body 示例补充 `providerId` 与 `providerHotelId`，不改真实 API。

## 测试

- 新增/更新源码契约测试，先确认 RED，再实现 GREEN；
- 首页测试锁定 `alertSummary.value` 写入和 `detailRequestSeq`；
- 竞争圈测试锁定 `editorRequestSeq`、安全区、button；
- 后端测试锁定刷新异常 502 文案，且不得 `.catch(() => [])`；
- 文档测试锁定 providerId；
- 三端全量测试、H5/Admin build、LSP；
- 双酒店 A→B→A 真实页面验收；
- 生产 PM2 与健康检查。

## 不在范围

- 不修改 `backend/public`；
- 不改 API 路径、集合名、字段名；
- 不改竞争圈套餐上限；
- 不改跨集团限制；
- 不读取 `.env`；
- 不触碰现有 stash。
