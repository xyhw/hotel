# 共享主采 Future7d 去重设计

日期：2026-08-15

## 背景

统一采集队列已经把主采、竞争圈和未来 7 天价格采集纳入同一套 `ScrapeJob` 消费流程。共享主采会向供应商请求一次，然后为每个订阅用户创建独立的 `ScrapeRecord`。

当前实现会对每条用户记录分别派生一个 `future7d` job。同一酒店、同一父主采任务因此可能重复请求供应商多次。线上已观察到同一父任务生成 2 至 4 个 `future7d` job。数据结果正确，但请求数、通道冷却概率和任务耗时被订阅用户数量成倍放大。

## 目标

- 同一共享主采任务最多创建一个 `future7d` job。
- 供应商未来 7 天价格只采集一次。
- 结果写回本轮所有订阅用户对应的 `ScrapeRecord`。
- 保持每个用户的采集记录自包含，不改变报表、AI 建议和历史查询的数据约定。
- 保持现有单用户主采和历史单目标 `future7d` job 兼容。

## 非目标

- 不改变竞争圈任务派生。不同用户可以配置不同竞争圈，仍按用户记录分别处理。
- 不改变 scheduler 周期、批次或套餐采集间隔。
- 不调整 provider 并发控制或通道 cooldown。
- 不新增管理端页面。

## 方案选择

采用“一个 future7d job 绑定多个目标记录”的方案。

未采用的方案：

1. 多个 future7d job 加分布式去重锁。该方案仍需在 job 间共享结果和协调状态，复杂度高于单 job 多目标。
2. 只写父任务的一条记录，读取时为其他用户复用。该方案会破坏每用户 `ScrapeRecord` 自包含的现有约定，影响范围过大。

## 数据模型

在 `ScrapeJob` 增加：

```js
targetScrapeRecordIds: [{
  type: mongoose.Schema.Types.ObjectId,
  ref: 'ScrapeRecord'
}]
writeSuccessCount: { type: Number, default: 0 }
writeFailureCount: { type: Number, default: 0 }
writeErrors: [{
  recordId: mongoose.Schema.Types.ObjectId,
  message: String
}]
```

约束：

- `writeErrors` 最多保存前 10 条失败，避免任务文档无限增长。
- 保留现有 `targetScrapeRecordId`，兼容已存在的单目标任务。
- 新任务可继续设置 `targetScrapeRecordId` 为第一个目标，保持现有后台列表和旧代码读取兼容。
- 执行时将单数和数组字段归一化、去重后得到目标集合。

## 主采派生流程

### 共享主采

1. 主采只请求供应商一次。
2. 为每个订阅用户持久化独立 `ScrapeRecord`。
3. 竞争圈仍按每条记录现有配置分别派生。
4. 收集所有新建记录的 `_id`。
5. 只调用一次 `enqueueFuture7dJob`，传入全部目标记录 ID。
6. 派生前检查同一 `parentJobId + jobType=future7d` 是否已有 `queued`、`running` 或 `success` 任务；存在则不重复创建。

### 单用户主采

保持现有行为，派生一个包含单个目标记录 ID 的 `future7d` job。

### 每日兜底 scheduler

每日 future7d 兜底仍保留。它只为缺少未来 7 天价格且没有有效 future7d 子任务的记录入队。若同一父主采任务关联多条缺失记录，应合并为一个多目标任务。

## Future7d 执行流程

1. 根据 job 的主酒店信息调用 `collectFuture7d` 一次。
2. 供应商调用失败：抛出异常，job 失败并使用现有队列重试策略。
3. 供应商调用成功后，逐个执行 `ScrapeRecord.findByIdAndUpdate(recordId, { futurePrices })`。
4. 每条写回单独捕获异常，不影响其他记录写入。
5. 保存：
   - `writeSuccessCount`
   - `writeFailureCount`
   - 最多 10 条 `writeErrors`
6. 至少一条记录写回成功：job 成功，不重新请求供应商。
7. 所有目标记录均写回失败：抛出异常，job 失败并进入现有重试流程。

## 幂等性

- 写回通过目标 `_id` 更新已有记录，不创建新的 `ScrapeRecord`。
- 重复执行会覆盖 `futurePrices` 数组，不会追加重复日期。
- 派生阶段按 `parentJobId + jobType` 检查有效任务，防止重复入队。
- 目标 ID 在入队和执行时去重。
- 已删除或不存在的目标记录计入写回失败，但不会阻止其他目标记录成功。

## 部分成功语义

已确认采用“允许部分成功”：

- 例如 4 个目标中 3 个写回成功、1 个失败，job 标记成功，统计 `3/1`。
- 不为失败记录单独派生补写 job，避免增加任务类型和状态复杂度。
- 后台 API 可通过统计字段识别部分成功任务。
- 如果 0 个目标写回成功，job 必须失败，不允许静默成功。

## 可观测性

现有 `/api/admin/scrape-jobs` 和任务详情返回新增统计字段，不新增路由。

建议日志：

```text
[queue] 酒店名 未来7天采完 future:7 targets:4 success:3 failed:1
```

管理端页面本次不修改。

## 兼容性

- 历史 `future7d` job 只有 `targetScrapeRecordId` 时，执行器将其转换成单元素目标集合。
- 旧 job 两个目标字段都为空时，继续使用现有 `parentJob.scrapeRecordId` 兜底。
- `competitor` job 继续使用单目标记录，不受此次改造影响。

## 测试计划

1. 共享主采 4 个订阅记录只派生 1 个 future7d job。
2. 单用户主采仍派生 1 个 future7d job。
3. 同一父任务已存在 queued/running/success future7d job 时不重复入队。
4. future7d 执行仅调用一次供应商并写入全部目标记录。
5. 4 条目标中 3 成功、1 失败：job 成功，统计为 `3/1`。
6. 所有目标写回失败：job 失败并触发现有重试。
7. 历史单目标 job 仍能正常写回。
8. 多次执行覆盖 `futurePrices`，不创建重复 ScrapeRecord。
9. 全量后端测试继续通过。
10. 真实队列验证同一 `parentJobId` 只有一个 future7d job，且所有目标记录均获得相同的 7 天价格。

## 验收标准

- 同一共享父主采任务只有一个 future7d job。
- 供应商 future7d 请求次数不再随订阅用户数量增长。
- 所有成功目标记录的 `futurePrices` 内容一致且包含 7 天数据。
- 部分写回失败可从任务统计字段识别。
- 队列无新增卡住任务，现有 provider 并发控制保持不变。
