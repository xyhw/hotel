# HotelRadar H5 快照包部署说明

> 包生成时间：2026-10-27 ｜ 对应代码版本：`d8bf2a2`（含全部 H5 改动）
> 目标：腾讯云 42.193.222.141 上 hotelclaw.zhuojing.cc 的 nginx 静态目录

## 本次更新内容

- **免密登录落地页换 JWT**：`/auth/callback?token=` 现在用一次性 magic token 调 `POST /api/auth/magic-login` 换正式 JWT 后落地（配合后端 d8bf2a2，**上传后免密登录端到端即可用**）
- **手机号字段**：注册表单（选填）+ 「我的」页编辑手机号（提示：填写后飞书机器人私聊自动关联）
- 此前攒批次齐传：footer 修复、动态 tab、空态文案、锦江坐标、携程绑定标注

## 部署步骤（腾讯云上执行）

```bash
# 0. 找到 nginx 静态目录（如果不知道路径）
grep -rn "root" /etc/nginx/nginx.conf /etc/nginx/conf.d/ 2>/dev/null | grep -v '#'

# 1. 备份当前线上版本（回滚保险）
cd <nginx静态目录的上级>
cp -r <静态目录> <静态目录>.bak-$(date +%m%d)

# 2. 上传本包到服务器（示例：scp 从 NAS 拉取，或用面板上传）
#    scp -r hotelclaw-h5-snapshot-20261027/* user@42.193.222.141:<nginx静态目录>/

# 3. 解压覆盖（若用面板上传 tar 包）
tar -xzf hotelclaw-h5-snapshot-20261027.tar.gz -C <nginx静态目录> --strip-components=1

# 4. 验证（本机或任意机器）
curl -s https://hotelclaw.zhuojing.cc/ | grep -o 'index-[A-Za-z0-9_-]*\.js'
#    应显示 index-BE-UT4v6.js（本次新指纹）
```

## 验证清单（上传后 2 分钟）

1. `curl https://hotelclaw.zhuojing.cc/` 返回的 index.html 引用 `index-BE-UT4v6.js`
2. 浏览器打开 `https://hotelclaw.zhuojing.cc/login` → 注册页应出现**手机号（选填）**输入框
3. **免密登录端到端**：飞书私聊机器人发「登录」→ 点回执里的链接 → 应直接登录进首页（无需输密码）
4. 飞书发「建议」「告警」→ 回执尾部链接点开 → 登录后应落在对应页面

## 回滚

```bash
cd <nginx静态目录的上级>
rm -rf <静态目录> && mv <静态目录>.bak-MMDD <静态目录>
```

## 注意

- `index.html` 与 `assets/` 必须**一起全量覆盖**（入口与资源指纹配套）
- 旧的 `assets/index-*.js` 等历史 hash 文件**先不要删**（老缓存用户可能仍在用；稳定一周后可清理）
- nginx 配置无需任何改动（纯文件替换）
