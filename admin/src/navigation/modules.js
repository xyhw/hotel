import { getAdminSurfaceEntries } from '../../../shared/adminSurfaceCatalog.mjs'

const componentLoaders = {
  dashboard: () => import('../views/Dashboard.vue'),
  users: () => import('../views/Users.vue'),
  hotels: () => import('../views/Hotels.vue'),
  plans: () => import('../views/Plans.vue'),
  credits: () => import('../views/Credits.vue'),
  scrape: () => import('../views/Scrape.vue'),
  'scrape-settings': () => import('../views/ScrapeSettings.vue'),
  alerts: () => import('../views/Alerts.vue'),
  orders: () => import('../views/Orders.vue'),
  logs: () => import('../views/Logs.vue'),
  'ai-settings': () => import('../views/AiSettings.vue'),
  'mail-settings': () => import('../views/MailSettings.vue'),
  'wechat-settings': () => import('../views/WechatSettings.vue'),
  'ctrip-login': () => import('../views/CtripLogin.vue'),
  'robot-groups': () => import('../views/RobotGroups.vue'),
  'feishu-apps': () => import('../views/FeishuApps.vue'),
  settings: () => import('../views/Settings.vue'),
}

export const adminModules = getAdminSurfaceEntries('web').map((entry) => ({
  ...entry,
  component: componentLoaders[entry.id],
}))

export function getAdminMenuPaths() {
  return adminModules.map((item) => item.path)
}

export function getAdminChildRoutes() {
  return adminModules.map((item) => ({
    path: item.path.replace(/^\//, ''),
    name: item.name,
    component: item.component,
    meta: {
      title: item.title,
      icon: item.icon,
      moduleId: item.id,
    },
  }))
}
