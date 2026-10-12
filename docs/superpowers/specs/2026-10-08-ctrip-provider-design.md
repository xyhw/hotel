# 携程（Ctrip）Provider 设计

> 状态：待批准 | 日期：2026-10-08 | 关联：[2026-10-07-scrape-retry-design.md](./2026-10-07-scrape-retry-design.md)

## 1. 背景与目标

为 HotelRadar 新增第三家 provider：**携程**。用户输入携程酒店名称 → 搜到目标酒店 → 各房型实时价格采集 → 支持定时记录（历史价格追踪）。

用户高频需求：**每店每天 ≥10 次，共几百个酒店**（总量约 2000–5000+ 次/天）。

## 2. 可行性结论（四层证据链，全部实测）

| 层 | 探测方式 | 结果 | 证据 |
|---|---|---|---|
| 签名层 | curl 直连接口 | ❌ `11010 Operation Forbidden` / `head should not be empty` 400 | 无浏览器必被挡 |
| 指纹层 | 普通 Playwright headless + JS 反检测（webdriver 抹除 / AutomationControlled 禁用 / headless=new） | ❌ `htlSpiderActionErrorCode` | 检测在 C++/网络层，JS 层无效 |
| 指纹层 | **CloakBrowser 定制 Chromium v146（未登录 headless）** | ✅ 通过 | 返回完整业务数据：`roomList[5]`、`physicRoomMap`（房型名）、`saleRoomMap[7]`（售卖方案） |
| **价格层** | CloakBrowser 已过指纹、**未登录** | ❌ `buttonText:"登录看低价"` + `isHidePrice:true` + `displayPrice` 空 | **价格在服务端按登录态隐藏**，任何浏览器技术绕不过 |

### 关键推论
1. **登录态是唯一钥匙**（服务端逻辑），CloakBrowser 只解决指纹层 → **方案 A「带登录态浏览器通道」实锤为唯一路径**
2. 参考实证：RateGuard 用**普通 Chromium + 登录态**即可成功（登录态已解锁价格）；普通 headless 在指纹层就被挡 → 建议 **CloakBrowser + 登录态双保险**
3. 登录后无需改采集逻辑：价格字段 `priceInfo.price` 服务端自动下发
4. 未登录仍可拿到：房型名、售卖方案、早餐/取消政策、剩余房量（`remainRoomQuantity`）→ 可作为「价格为空时的降级信息」

## 3. 频率风险与降险设计（路径①起步，路径②预留）

### 量级算账（用户需求）
- 300 店 × 10 次/天 = **3000 次/天** ÷ 24h ≈ **每 29s 一次** → 真人不可能，行为画像必然异常
- 单账号 + 单 IP 裸跑必触发风控：L1 验证码 → L2 登录态失效 → L3 限期冻结

### 默认路径①（本期实现）：降频 + 真人化节奏
| 杠杆 | 配置 | 说明 |
|---|---|---|
| 降频 | 每店 4–6 次/天（默认 5 次） | 早晚各 2–3 次，可配置 |
| 时刻随机化 | ±60 分钟抖动 | 避免固定时刻的机械画像 |
| 批次化 | 全店串行 + 随机延迟 8–25s | 单次任务内逐店串行，店间随机等待 |
| 总量限流 | 单账号日上限（默认 500 次） | 超限当日跳过，次日恢复 |
| 即停转人工 | 403 / 11010 / 验证码 / 登录失效 | 立即停批，企微通知人工介入 |
| 登录门禁检查 | 每次任务前探测登录态 | 失效即停批，不空跑 |

**路径①预期**：L3 概率低，L2（验证码/登录态失效）偶发但可承受（企微通知重登）。

### 路径②（预留，本期不实现）：多账号池 + 代理池
- 5–10 账号轮换，单账号日 ≤300 次分摊
- 住宅代理池换 IP（注意**同 IP 多账号关联**风险，账号↔IP 绑定映射）
- 仅通过配置项预留接口（`CTRIP_ACCOUNTS`、`CTRIP_PROXY_URLS`），不实现代码

## 4. 架构

### 4.1 新增文件

```
backend/src/lib/ctrip-browser.mjs        # CloakBrowser 封装：launch 单例、登录态 profile、监听采集
backend/src/lib/ctrip-session.mjs        # 登录态生命周期：手动登录引导、失效检测、企微通知
backend/src/services/scrapeProviders/ctripProvider.mjs  # provider 入口（search / scrape）
backend/test/ctripProvider.test.mjs      # 单测
```

### 4.2 provider 注册

`registry.mjs`：
```js
const DEFAULT_PROVIDER_IDS = ['jinjiang', 'huazhu', 'ctrip'];
```
`ctripProvider.mjs`：
```js
export const ctripProvider = {
  id: 'ctrip',
  capabilities: ['search'],
  async searchHotels(keyword, city) { ... },   // 浏览器内搜索
  async scrapeHotelRates(ctx, checkIn, checkOut) { ... }, // 浏览器采集
};
```

### 4.3 调用链

```
hotelSearch.runProviderChain → ctripProvider.searchHotels（浏览器搜索页输入→候选确认→返回列表）
scrapeService.triggerScrape    → scraper.setMode('browser') + ctrip 通道 → ctrip-browser 监听接口
scheduler（既有）              → 每店降频调度 → ctrip 任务串行队列
```

## 5. 采集核心：`ctrip-browser.mjs`

### 5.1 浏览器生命周期
```js
// 单例：全进程只建一个浏览器实例（free 版限 1 并发 session）
let _browser = null;
async function getBrowser() {
  if (!_browser) {
    _browser = await launch({                       // CloakBrowser launch
      headless: false,                              // 官方建议（有头更稳）
      userDataDir: await getSessionDir(),           // 持久化登录态
    });
  }
  return _browser;
}
```
- **headless:false 部署要点**：NAS 无显示器 → 用 Xvfb 虚拟显示器（`xvfb-run` 或系统级 Xvfb），或实测 `--headless=new` 是否足够（CloakBrowser 官方警告部分站点仍检测 headless，需真机验证）
- **userDataDir 持久化**：登录态存 `backend/data/ctrip-profile/`（gitignore），重启不丢

### 5.2 采集流程（监听接口）
```js
async function scrapeHotelRatesByUrl(url, { checkIn, checkOut }) {
  const { page } = await openPage();
  let result = null;
  page.on('response', async (res) => {
    if (res.url().includes('getHotelRoomListInland')) {
      result = await parseRoomListResponse(await res.json());
    }
  });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitForResponse(result, 30000);   // 30s 内等接口返回
  return result;
}
```

### 5.3 响应解析（`parseRoomListResponse`）
```js
// 输入：getHotelRoomListInland 的 data.data
// 输出：映射到 ScrapeRecord.rooms（零模型改动）
const data = json.data.data;

rooms = Object.values(data.saleRoomMap).map((sale) => {
  const phys = data.physicRoomMap[String(sale.physicalRoomId)] || {};
  return {
    name:     phys.name || sale.name,     // 房型名（如"朝暮序·栖梦大床房"）
    minPrice: sale.priceInfo?.price ?? null,  // 登录后才有
    stock:    sale.bookingStatusInfo?.remainRoomQuantity ?? null,
    status:   deriveStatus(sale.bookingStatusInfo),  // 售罄/紧张/偏少/充足
  };
});
```
- **房型粒度决策**：采集**售卖方案粒度**（saleRoomMap 每项），`physicRoomMap` 用于补房型名。同一物理房型多个售卖方案（不同早餐/取消政策）会产出多条 rooms——与现有 jinjiang/huazhu 的 rooms 语义一致（每行一个可售组合）
- **价格缺失降级**：未登录时 `priceInfo` 空 → `minPrice:null`，但 stock/status 仍可用（UI 已支持空价格？需确认前端容错，若否→前端加 `--` 展示）

### 5.4 登录态检查
```js
async function checkLoginState(page) {
  // 打开详情页 → 看 buttonText
  const soldOut = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')]
      .find((b) => b.textContent.includes('登录'));
    return btn?.textContent || '';
  });
  return soldOut.includes('登录看低价') ? { ok: false, reason: 'not_logged_in' } : { ok: true };
}
```

## 6. 登录态生命周期：`ctrip-session.mjs`

### 6.1 首次登录（用户手动，脚本不代登）
```
1. 运行 CLI：node backend/scripts/ctrip-login.mjs
2. CloakBrowser 启动 → 打开 https://passport.ctrip.com/ 登录页
3. 用户手动扫码/账号密码登录（脚本只等待）
4. 检测到已登录（profile cookie 写入）→ 关闭浏览器
5. 登录态持久化在 userDataDir，后续自动复用
```

### 6.2 失效检测与通知
- 每次采集前 `checkLoginState`（快照探测，开销 <2s）
- 失效（`登录看低价` 出现）→ 停批 → 企微推送「携程登录态已失效，请运行登录脚本」
- 复用既有 `notificationService` / `notifyChannels` 通道

### 6.3 安全边界（照搬既有合规）
- 不代填账号密码、不绕过验证码、不扩大采集范围
- 合规文案：仅监控自己经营/拥有/授权酒店

## 7. 调度设计（复用既有 scheduler）

- `scheduler.mjs` 既有 `getScrapeIntervalMinAsync(user.plan)` + `minRevisitMs` 已有「按 plan 的 revisit 间隔」
- 新增 ctrip 专用频率覆盖：`CTRIP_MAX_DAILY_PER_HOTEL=5`、`CTRIP_JITTER_MIN=30`、`CTRIP_DELAY_BETWEEN_HOTELS_MS=[8000,25000]`、`CTRIP_DAILY_CAP=500`
- 任务执行：ctrip 通道串行队列（全局单浏览器 → 天然串行），队列前检查登录态与日额度
- 失败处理：沿用 scrape-retry 设计的重试/冷却机制（channel 级冷却天然复用）

## 8. 风险清单

| 风险 | 概率 | 缓解 |
|---|---|---|
| 登录态失效（L2） | 中（降频后） | 停批 + 企微通知 + 手动重登 |
| 封号（L3） | 低（路径①） | 降频 + 真人化 + 日额度；路径②预留 |
| 前端展示空价格 | 中 | 确认/补 `--` 容错 |
| 有头模式无显示器 | 必现 | Xvfb 或 headless=new 实测 |
| CloakBrowser free 并发限制 | 必现 | 全局单浏览器串行（架构已如此） |
| 远期日期无价格（非风控） | 中 | 探测日期因素，区分「真无价」与「日期无价」 |

## 9. 任务分解

- T1：`ctrip-session.mjs` — profile 持久化 + 手动登录 CLI + 失效检测 + 企微通知
- T2：`ctrip-browser.mjs` — CloakBrowser 单例 + `scrapeHotelRatesByUrl` + `parseRoomListResponse` + 登录门禁
- T3：`ctripProvider.mjs` — searchHotels（浏览器搜索页输入→候选确认）+ 注册 registry
- T4：scheduler 频率覆盖 + 串行队列 + 日额度 + 即停转人工
- T5：单测（mock 浏览器响应/登录态）+ 既有全量回归
- T6：部署 — Xvfb/字体/二进制路径 + 登录态引导 + 企微通知验证

## 10. 待确认（进入实现前）

1. **路径确认**：默认按路径①（每店 4–6 次/天）实现，路径②仅预留配置——是否认可？
2. **房型粒度**：售卖方案粒度（同一房型多套餐=多行）——是否认可？
3. **记录保留**：ScrapeRecord 按天一条（既有），futurePrices 7 天远期（既有）——不改模型，是否认可？
