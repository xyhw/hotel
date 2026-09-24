# 酒店选择器质量加固 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复首页统计、两类请求竞态、候选刷新缓存破坏、弹层安全区、按钮语义和 API 文档问题。

**Architecture:** 前端使用单调递增请求序号实现 latest-request-wins；后端将“刷新异常”与“真实空结果”分离；其余为语义和文档修复。全部按 RED→GREEN 执行，不修改 backend/public。

**Tech Stack:** Vue 3、TypeScript、Vant、Express、Node.js node:test、Vite。

---

### Task 1: 先写失败测试

**Files:**
- Modify: `frontend-h5/tests/homeCockpit.test.mjs`
- Modify: `frontend-h5/tests/hotelCopy.test.mjs`
- Modify: `backend/test/hotelCopy.test.mjs`

- [ ] 增加首页断言：存在 `alertSummary.value =`、`detailRequestSeq`、请求序号相等校验。
- [ ] 增加竞争圈断言：存在 `editorRequestSeq`、旧请求保护、`env(safe-area-inset-bottom)`、`<button type="button" class="comp-manage"`。
- [ ] 增加后端断言：包含 502 文案“候选酒店刷新失败，请稍后重试”，候选刷新路径不再出现 `.catch(() => [])`。
- [ ] 增加文档断言：搜索 URL 包含 `providerId=jinjiang`，Body 包含 `providerId`、`providerHotelId`。
- [ ] 运行 H5/Backend 对应测试，确认因缺少实现按预期失败而非语法错误。
- [ ] 提交：`test: lock selector quality hardening behavior`。

### Task 2: 修复首页统计与详情竞态

**Files:**
- Modify: `frontend-h5/src/pages/Home.vue`
- Test: `frontend-h5/tests/homeCockpit.test.mjs`

- [ ] 在 monitors/alertResp 返回后写入：

```ts
alertSummary.value = {
  unreadCount: Number(alertResp?.unreadCount || 0),
  pendingCount: Number(alertResp?.pendingCount || 0),
}
```

- [ ] 在模块状态区新增 `let detailRequestSeq = 0`。
- [ ] 每次 `loadCurrentDetail` 执行 `const requestSeq = ++detailRequestSeq`。
- [ ] 成功和失败路径写状态前都校验：

```ts
if (requestSeq !== detailRequestSeq || currentHotelId.value !== requestedHotelId) return
```

- [ ] 运行首页测试和 H5 全量测试，确认 GREEN。
- [ ] 提交：`fix: restore home alerts and harden hotel switching`。

### Task 3: 修复竞争圈编辑器竞态、按钮和安全区

**Files:**
- Modify: `frontend-h5/src/pages/Competitors.vue`
- Modify: `frontend-h5/src/components/CompetitorStrip.vue`
- Test: `frontend-h5/tests/hotelCopy.test.mjs`

- [ ] 新增 `let editorRequestSeq = 0`。
- [ ] `loadCompetitorEditor` 开头捕获 `const requestSeq = ++editorRequestSeq`。
- [ ] 请求成功、catch、finally 更新状态前均校验 `requestSeq === editorRequestSeq`。
- [ ] 只有最新请求可以设置 `candidateLoading=false`。
- [ ] `.popup-wrap` 使用安全区底部 padding。
- [ ] `调整竞争圈` 改为原生 button，样式增加 `border:0; background:transparent; padding:0; font:inherit;`。
- [ ] 运行 H5 对应测试、全量测试和 build。
- [ ] 提交：`fix: prevent stale competitor editor updates`。

### Task 4: 刷新异常保留候选缓存

**Files:**
- Modify: `backend/src/routes/hotels.mjs`
- Modify: `backend/test/hotelCopy.test.mjs`

- [ ] 仅在 `forceRefresh` 主动刷新异常时返回：

```js
return res.status(502).json({ error: '候选酒店刷新失败，请稍后重试' });
```

- [ ] 异常发生前不改 `nearbyCandidates`/`nearbySource`，不调用保存。
- [ ] 搜索成功返回空数组时保持原有“真实空结果”语义。
- [ ] 运行后端对应测试和全量测试。
- [ ] 提交：`fix: preserve competitor cache on refresh failure`。

### Task 5: 补齐 API 文档并完成验证

**Files:**
- Modify: `docs/API_GUIDE.md`
- Test: `backend/test/hotelCopy.test.mjs`

- [ ] 搜索示例改为：

```http
GET /api/hotels/search?providerId=jinjiang&q=关键词&city=城市
```

- [ ] 增加 `providerId` 必填说明，允许 `jinjiang`、`huazhu`。
- [ ] 添加酒店 Body 加入 `providerId` 和 `providerHotelId`。
- [ ] 运行 Backend、H5、Admin 全量测试，运行 H5/Admin build。
- [ ] 对修改文件运行 LSP error 诊断。
- [ ] 真实验证首页统计、A→B→A、竞争圈连续打开和刷新失败缓存保留。
- [ ] 清理临时账号和数据；不读取 `.env`，使用已批准的 docker exec mongosh 路径。
- [ ] 重启 Backend/H5，确认 PID 变化、PM2 online、H5 200、health ok。
- [ ] 检查工作区干净；若 city-codes 被运行时更新，只单独 stash，不提交。
- [ ] 提交：`docs: document required hotel provider`。
