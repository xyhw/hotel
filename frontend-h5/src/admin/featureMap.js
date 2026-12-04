import { getAdminSurfaceEntries } from '../../../shared/adminSurfaceCatalog.mjs'

const componentLoaders = {
  users: () => import('../pages/AdminUsers.vue'),
  groups: () => import('../pages/AdminGroups.vue'),
  plans: () => import('../pages/AdminPlans.vue'),
  credits: () => import('../pages/AdminCredits.vue'),
  monitors: () => import('../pages/AdminMonitors.vue'),
  orders: () => import('../pages/AdminOrders.vue'),
  scrape: () => import('../pages/AdminScrape.vue'),
  logs: () => import('../pages/AdminLogs.vue'),
  settings: () => import('../pages/AdminSettings.vue'),
  'ai-settings': () => import('../pages/AdminAiSettings.vue'),
  'feishu-apps': () => import('../pages/AdminFeishuApps.vue'),
  robots: () => import('../pages/AdminRobots.vue'),
}

export const adminFeatures = getAdminSurfaceEntries('h5').map((entry) => ({
  ...entry,
  component: componentLoaders[entry.id],
}));

export function getAdminFeatureIds() {
  return adminFeatures.map((feature) => feature.id);
}

export function getAdminRouteRecords() {
  return adminFeatures.map((feature) => ({
    path: feature.path,
    name: feature.name,
    component: feature.component,
    meta: {
      requiresAdmin: true,
      featureId: feature.id,
      title: feature.title,
    },
  }));
}
