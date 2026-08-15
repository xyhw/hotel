# HotelRadar H5

## Dev
```bash
npm install
npm test
npm run build
npm run dev
```

## Env
```
VITE_API_BASE=http://localhost:3000
```

## Mobile Ops

H5 当前不仅承担主用户端，也承担移动值守面。管理路由基线如下：

- `/admin/users`
- `/admin/groups`
- `/admin/plans`
- `/admin/monitors`
- `/admin/orders`
- `/admin/scrape`
- `/admin/logs`
- `/admin/settings`

`/admin` 仅作为移动值守入口页。当前 H5 不承载预警管理、采集与调度、AI 配置、邮件中心等复杂后台模块。

这些能力以 `admin/` 的后端接口和业务规则为准，不维护第二套后台规则。
