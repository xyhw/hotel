# 采集重试策略优化实施计划

> **面向执行代理：**必须按任务逐项执行，并遵循 TDD（先写失败测试，再实现）。此计划只覆盖当前任务内的错误分类与有限重试，不包含队列级重试或部署变更。

**目标：**在不增加调度频率、上游请求压力或削弱反爬保护的前提下，只对可证明发生于请求发送前的瞬时连接错误使用现有重试预算，提高此类故障下的采集成功率。

**架构：**`HotelScraper._tryChannel` 为每次通道失败补充结构化错误元数据；`fetchHotelData` 汇总全部通道失败的分类；`_shouldRetryScrape` 仅在完整链路中的每个失败都属于安全白名单时重试。保留现有 `retryWithBackoff` 次数、间隔、通道顺序、通道冷却、任务队列和调度不变。

**技术栈：**Node.js ES Modules、`node:test`、`node:assert/strict`、现有 `retryWithBackoff`。

---

## 文件范围

- 修改 `backend/src/lib/scraper.mjs`：提取稳定错误分类、在通道链错误上汇总失败元数据、按保守白名单判定整链重试。
- 修改 `backend/test/scraperChannelIsolation.test.mjs`，或新增 `backend/test/scraperRetryPolicy.test.mjs`：针对可导出的纯分类助手及可注入的 scraper 行为建立确定性测试。优先避免真实网络、真实等待和共享 Axios 全局 mock。
- 不修改 `backend/src/services/scrapeQueue.mjs`、`backend/src/services/scheduler.mjs`、`backend/src/app.mjs`、数据库模型、生产环境变量或部署文件。

## 约束及精确定义

1. 可重试白名单只允许明确表明请求发送前连接未建立的错误。第一版仅考虑 `ENOTFOUND` 和 `ECONNREFUSED`，但实施前必须确认错误来自所用客户端且语义确实是连接建立失败；若无法确认则不重试。
2. `ETIMEDOUT`、`ECONNRESET`、其他 `ECONN*`、HTTP 5xx、429、认证/签名、封禁、空房型、冷却跳过、解析错误及未知错误均不可重试。
3. 完整通道链存在多个失败原因时，只有每个实际尝试通道都失败于白名单连接错误，且链上不存在冷却、禁用或其他未尝试状态，才允许重试。保守地将任何通道冷却/禁用作为不可重试原因，防止整链重放被冷却保护的请求。
4. 继续使用 `fetchWithRetry` 现有默认值（`maxRetries = 2`、`baseDelay = 2000`、`maxDelay = 12000`）。不改变 `retryWithBackoff`。
5. 每次整链重试仍执行现有通道选择、通道请求间隔和冷却判断；不得缓存或跳过冷却状态。
6. 结构化元数据只包含安全、稳定字段（通道名、分类代码、是否允许重试）；不得放入 URL、凭据、请求/响应正文。

## 任务 1：建立错误分类单元测试

**文件：**`backend/src/lib/scraper.mjs`、`backend/test/scraperRetryPolicy.test.mjs`

- [ ] **步骤 1：确认 Axios/底层请求错误码语义。**查看项目锁定版本与 API 包装方式；用已存在日志/源码确认 `ENOTFOUND`、`ECONNREFUSED` 表示连接建立前失败。若无法确认，应将实现白名单进一步收窄为空并停止，不可凭猜测重试。
- [ ] **步骤 2：为错误分类助手写测试。**测试 `ENOTFOUND`、`ECONNREFUSED` 返回允许重试；测试 `ETIMEDOUT`、`ECONNRESET`、429、403、`API_BLOCKED`、`EMPTY_ROOM_LIST`、`CHANNEL_COOLDOWN`、任意未知错误都不允许重试。分类助手应纯函数且不进行网络请求。
- [ ] **步骤 3：运行测试确认失败。**运行：`cd backend && NODE_ENV=test node --test test/scraperRetryPolicy.test.mjs`。预期：因分类助手尚不存在而失败。
- [ ] **步骤 4：实现最小纯分类助手。**在 `scraper.mjs` 中将单个错误映射到 `{ code, retryableBeforeSend }` 等结构化结果；对未明确允许的错误默认不可重试。不要把通用 `normalizeErrorMeta` 中的 `network` 或 `timeout` 等宽泛类别直接当作安全重试许可。
- [ ] **步骤 5：重复运行定向测试。**运行同上命令。预期：分类边界测试全部通过。

## 任务 2：将结构化错误贯穿通道链并控制整链重试

**文件：**`backend/src/lib/scraper.mjs`、`backend/test/scraperRetryPolicy.test.mjs`

- [ ] **步骤 1：写完整链重试判定测试。**覆盖：所有已尝试通道皆为白名单连接失败时允许整链重试；混入限流、冷却、空房型、超时、连接重置或未知错误任一项时拒绝；通道禁用/冷却视为拒绝；没有可用通道也拒绝。
- [ ] **步骤 2：运行测试确认失败。**运行定向测试；预期：整链判定测试失败。
- [ ] **步骤 3：通道失败时保留结构化元数据。**在 `_tryChannel` 捕获原始错误时附加错误码/安全分类，同时保留现有 `channelUsed`、`channelChain`、`cooldownHit` 语义。冷却及模式禁用路径分别明确标记为非重试原因。
- [ ] **步骤 4：在 `fetchHotelData` 汇总通道错误。**为锦江、华住各通道失败收集结构化原因；构造 `SCRAPE_CHAIN_FAILED` 时添加可供程序判定的原因数组或汇总布尔标志。保持原有可读错误文本、`channelChain` 和 `cooldownHit` 字段可兼容现有日志及错误落库。不要通过解析拼接后的 `message` 推导安全重试资格。
- [ ] **步骤 5：更新 `_shouldRetryScrape`。**对于 `SCRAPE_CHAIN_FAILED`，只依据结构化整链标志决定；仅当所有通道错误都符合白名单且无冷却/禁用时返回 true。对于非整链错误，除明确白名单的请求前连接故障外均返回 false。
- [ ] **步骤 6：确认超时边界。**现有任务外层超时为 90 秒、内部重试预算不变。不得因重试更改队列任务/调度频率。无需新增计时器；若现有 `retryWithBackoff` 预算与任务超时冲突，记录为风险，不扩大任一上限。
- [ ] **步骤 7：运行定向测试。**运行：`cd backend && NODE_ENV=test node --test test/scraperRetryPolicy.test.mjs test/scraperChannelIsolation.test.mjs`。预期：全部通过，旧通道隔离行为保持不变。

## 任务 3：验证重试次数、退避及反爬不变量

**文件：**`backend/test/scraperRetryPolicy.test.mjs`

- [ ] **步骤 1：增加 `fetchWithRetry` 行为测试。**通过可注入的请求/退避依赖，或对单个 scraper 实例替换方法，断言一次请求前连接故障后成功时只执行现有预算允许的尝试；错误属于拒绝类别时只执行一次完整链；预算耗尽后返回现有 `{ ok: false, error, meta }` 形状。
- [ ] **步骤 2：验证退避参数和调用顺序。**断言传给 `retryWithBackoff` 的 `maxRetries`、`baseDelay`、`maxDelay` 未变；每轮内部通道调用仍按原通道顺序；原通道 delay/cooldown 方法每轮正常执行。若为测试添加依赖注入，仅限实例/模块本地，不改变生产配置或执行顺序。
- [ ] **步骤 3：验证失败元数据向队列兼容。**测试最终 `error.code` 仍为 `SCRAPE_CHAIN_FAILED`，`channelChain`、`channelUsed`、`cooldownHit` 保留，新增属性不包含敏感 URL、headers 或响应内容。
- [ ] **步骤 4：运行重试策略测试。**运行：`cd backend && NODE_ENV=test node --test test/scraperRetryPolicy.test.mjs test/scraperChannelIsolation.test.mjs test/scrapeQueue.test.mjs`。预期：全部通过，队列无行为变更。

## 任务 4：全量回归与变更审查

**文件：**仅前述源码和测试文件。

- [ ] **步骤 1：运行后端全量测试。**运行：`cd backend && NODE_ENV=test node --test --test-concurrency=1 test/*.test.mjs`。预期：全量通过。
- [ ] **步骤 2：执行静态校验。**运行：`node --check backend/src/lib/scraper.mjs && node --check backend/test/scraperRetryPolicy.test.mjs && git diff --check`。预期：无语法错误、无空白错误。
- [ ] **步骤 3：核对改动范围。**检查 `git diff -- backend/src/lib/scraper.mjs backend/test/scraperRetryPolicy.test.mjs backend/test/scraperChannelIsolation.test.mjs`；确认没有触及 scheduler、queue、间隔、冷却配置、并发或部署文件，也没有覆盖用户工作区的无关修改。
- [ ] **步骤 4：报告结论，不自动部署。**给出实测错误码白名单、定向/全量测试结果和残余风险。用户未明确要求时不重启 PM2、不部署、不提交。

## 设计验收映射

- 结构化分类及错误链传递：任务 1、2。
- 只对请求前瞬时连接故障重试，混合链拒绝：任务 1、2。
- 最大尝试次数、退避及任务预算不扩大：任务 3。
- 调度频率、并发、通道顺序、延迟、冷却不变：任务 3、4。
- 错误信息兼容且无敏感信息：任务 2、3。
- 覆盖成功、重试、拒绝、混合错误、预算耗尽、冷却和队列终态：任务 1–3。

## 自审记录

- 计划范围是单一子系统：现有 scraper 的通道错误分类和内部重试决策；无需拆分独立计划。
- 计划对设计里“连接拒绝示例”做了更严格约束：只有实施前验证客户端语义后才加入白名单，否则禁止加入。
- 队列级 `MAX_RETRIES` 默认关闭，不在计划内调整；终态失败行为因此保持原样。
- 未安排提交步骤或部署步骤，尊重当前工作区存在的无关未提交改动和用户未要求部署的边界。
