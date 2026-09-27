# 智能机器人交互通道（aibot）方案 v1

> 状态:待批。目标:告警交互闭环 + 群内 @ 人,与已上线的 webhook 通道形成双通道混合架构。

## 一、架构总览

**每酒店组织两条腿**:
1. **智能机器人**(管理后台创建,BotID+Secret)→ 群内交互:问答、告警卡片按钮处理、流式回复
2. **消息推送 webhook**(群内创建,key)→ 告警强提醒:@ 指定成员(手机号)

两者同群共存,后端统一在 alertService 分流。**关键限制(已核实官方文档)**:
- 智能机器人主动推送前提:**该群必须先有人 @过机器人**(拿到 chatid 的会话)
- 同一机器人同时只保持 1 条长连接;新连接踢旧连接(主备模式,不可多活)
- 回复/推送频率:每会话 30 条/min、1000 条/h
- 智能机器人不能 @ 群成员 → @ 靠 webhook 腿

## 二、数据模型(绑定关系重构)

```
AibotBinding(新模型)                     User(既有字段保留)
├─ userId(建监控的账号,权限归属)          ├─ wecomBotKey(机器人绑定:告警 @ 提醒腿)
├─ hotelId ←─→ 一酒店一绑定               ├─ pushChannel
├─ botId / botSecret(该酒店组织的机器人)  └─ wecomMentionMobile
├─ chatid(群会话 ID,激活后写入)
├─ status: pending | active | invalid
├─ lastActiveAt / activatedAt
└─ mentionMobiles?(暂缓,@ 走 webhook)
```

**绑定流程**:
1. 管理员在 HotelRadar 创建绑定:选酒店 → 生成一次性口令,如 `绑定码:HR-7X2K`(短时有效,如 15 分钟)
2. 该酒店组织的管理员把智能机器人拉进群 → 群里任何人 @机器人 说 `绑定 HR-7X2K <酒店名可选>`
3. aibot 守护进程收到消息 → 校验口令 → 写入 chatid → 状态 pending→active → 机器人回复「已绑定 XX 酒店 ✅」
4. 同群可再创建 webhook 消息推送,管理员把 key 填到 H5 酒店详情的「本店告警群」配置里(或随绑定流程一起)

**webhook @腿的绑定粒度**:从「用户级」升级为「酒店级」——每个绑定记录附一个 webhook key 字段(可选)。告警触发时:先发交互卡片(智能机器人腿)→ 再发 @ 文本(webhook 腿)。

## 三、aibot 守护进程(新常驻服务)

```
backend/src/aibot/                     PM2 第四应用: hotelradar-aibot
├─ daemon.mjs         入口:读 AibotBinding(每条一连接... 不行,同一机器人单连接)
├─ ...
```

**连接管理(关键约束)**:同一机器人单连接,但**不同酒店=不同机器人=不同连接**,守护进程按 botId 维护连接池(Map<botId, WSClient>)。SDK 自动心跳重连。新增绑定 → 连接池加连接;secret 变更 → 重连。

**命令路由**(群里 @机器人 + 指令词,首轮实现):
| 指令 | 行为 | 查询 |
|---|---|---|
| `绑定 <口令>` | 激活群↔酒店映射 | AibotBinding |
| `解绑` | 仅管理员:清 chatid,状态→pending | AibotBinding |
| `价格` / `今日价格` | 该店今日各房型最低价(流式) | ScrapeRecord |
| `竞对` / `竞对价格` | 该店竞对最新价对比(流式) | compareService |
| `告警` / `最新告警` | 最近 5 条告警(卡片) | Alert |
| `帮助` | 指令列表 | — |

未识别指令 → 提示指令列表(不透传 LLM,首版不接 AI;后续里程碑可把命令路由挂到 aiAdvice)。

## 四、告警推送链路改造

```
alertService.pushAlertNotification(user, ...)
└─ pushChannel==='aibot'(新枚举值)
   ├─ 查该 hotelId 的 AibotBinding(status=active)
   │   ├─ sendMessage(chatid, markdown 告警卡片[✅已处理|❌误报])
   │   └─ 若 binding.webhookKey: 再 sendWecomBotText(@提及文本) ← 复用已上线的 wecomBotService!
   ├─ binding 为 pending(群未激活)→ 走兜底:webhookKey 单发(若有)
   └─ 无绑定 → skipped: 'no_aibot_binding'
```

**卡片按钮闭环**:告警卡片带 task_id(=alertId)。点击「已处理/误报」→ `event.template_card_event` → 守护进程回写 Alert(status='resolved'/'ignored', handledNote)→ `updateTemplateCard` 把按钮改成「✅ 张三已处理」。

## 五、H5/Admin 界面改动

**H5**(最小改动):
- 酒店详情页「告警群绑定」入口:显示绑定状态;创建绑定生成口令(上面流程 1);展示口令引导话术
- 设置页已有的「告警通知」卡片保留(用户级 webhook 兜底通道)

**Admin**(运营视角):
- Hotels 页每店显示「告警群」状态列:未绑定/已激活/失效
- 绑定详情抽屉:口令生成历史、chatid、最后活跃时间、连接状态

## 五·二、告警卡片交互在群里的实际体验(设计)

```
🔴【价格告警】汉庭·郑州店 最低价上涨 12%
最低价 ¥388 → ¥434 (2026-09-27 10:30)
竞对:如家 ¥420 | 维也纳 ¥455
[✅ 已处理] [❌ 误报]        ← 模板卡片按钮
```

## 六、工作分解(估算)

| Task | 内容 | 量 |
|---|---真|---|
| 1 | aibot SDK 调研封装(WSClient 连接池、消息路由、口令绑定协议) | 0.5d |
| 2 | AibotBinding 模型 + 绑定口令 API(H5/Admin) | 0.5d |
| 3 | 守护进程主体:连接池 + 命令路由(价格/竞对/告警/帮助/绑定/解绑) | 1d |
| 复用 | alertService 分流(aibot 分支 + 复用 wecomBotService @ 腿) | 0.5d |
| 5 | 卡片按钮回写 Alert 状态闭环 | 0.5d |
| 6 | H5/Admin 绑定状态 UI | 0.5d |
| 7 | 文档(RUNBOOK/API_GUIDE) + PM2 托管 + 生产验证 | 0.5d |
| **合计** | | **~4d** |

## 七、风险与边界

1. **npm 官方源不可达**:本机 npm 走 npmmirror 拉 SDK 没问题,但安装时注意 lockfile 源锁定
2. **机器人 secret 泄漏**:secret 等同 webhook key;AibotBinding 入库加密(参照 wecomBotKey 待办,本地阶段先明文+API 脱敏)
3. **群静音**:群开「消息免打扰」时 webhook 腿静默失败(官方文档确认),aibot 腿不受影响
4. **24h 会话窗口**:回复需在用户消息 24h 内;aibot 主动推送无 24h 限制但有「先激活」前提
5. **流式 10min 超时**:命令式查询建议直接 finish=true 单帧回复,避免长事务
6. **单机器人单连接**:同一酒店组织多店共用一个机器人时,一个绑定共享连接;若各店独立机器人,连接池随绑定数线性增长(上限合理)
7. **测试策略**:SDK 官方无测试文档,守护进程的命令路由用事件帧注入做单测;连接管理用假 WS 服务端做集成测
