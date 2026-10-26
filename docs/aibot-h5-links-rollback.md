# 飞书机器人 · 链接版/纯文字版 双里程碑与回滚手册

> 2026-10-26 用户拍板：飞书机器人「加链接」与「不加链接」两个版本，随时可以回滚。

## 里程碑

| tag | 版本 | 说明 |
|---|---|---|
| `aibot-v1-plain` | d8bf2a2 | **纯文字版基线**——回执无任何业务深链（免密登录已存在） |
| `aibot-v2-links` | 本提交 | **链接版**——建议/告警/竞对/概览回执尾带 H5 详情链接 |

## 回滚方式（二选一）

### ① 运行时开关（推荐，秒级生效、无需发版）

```bash
# 关闭链接（回纯文字版）
# 编辑 .env 或 pm2 ecosystem 配置，加：AIBOT_H5_LINKS=0
pm2 restart hotelradar-aibot hotelradar-backend --update-env

# 重新开启（链接版）
# 去掉 AIBOT_H5_LINKS 或设为 1，再 restart
```

- 取值：`1`/`true`/`on`/不设 = 链接版（默认）；`0`/`false`/`off` = 纯文字版
- 验证生效：飞书私聊机器人发「建议」，回执尾应无 `👉` 链接行

### ② git 里程碑回滚（代码级）

```bash
git checkout aibot-v1-plain          # 回到纯文字基线（仅查看/对比）
# 或正式回退部署：
git revert <v2-links提交>            # 生成反向提交，保留历史
# 或（重写历史，慎用）：
git reset --hard aibot-v1-plain
```

回退后须 `pm2 restart hotelradar-backend hotelradar-aibot`。

## 开关范围

| 内容 | 受开关影响 |
|---|---|
| 建议/复盘 → 查看完整建议报告（/decision/ai/:hotelId） | ✅ 受控 |
| 告警 → 去处理告警（/decision） | ✅ 受控 |
| 竞对 → 查看竞争圈地图（/circle） | ✅ 受控 |
| 概览 → 查看门店工作台（/hotel?h=hotelId） | ✅ 受控 |
| 携程死态提示 → 查看绑定状态（/ctrip-binding） | ✅ 受控 |
| 免密登录链接（「登录」指令） | ❌ 不受控（独立功能，d8bf2a2） |

## 设计约束

- **每条回执 ≤1 个链接**：回执已含链接（如携程死态提示）时，详情链接自动跳过
- **空数据不带链接**：「最近无告警」「还没采到」类回执不追加（去处理空列表很奇怪）
- 链接域名与免密登录同源：DB 邮件配置 `frontendBaseUrl` > env `H5_BASE_URL` > `FRONTEND_H5_BASE_URL` > `APP_BASE_URL` > `http://127.0.0.1:5174`
- 实现单点：`backend/src/aibot/h5Links.mjs`——所有链接注入都经过它，开关一处收口
