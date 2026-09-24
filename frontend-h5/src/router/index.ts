import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import Home from '../pages/Home.vue'
import Search from '../pages/Search.vue'
import MonitorList from '../pages/MonitorList.vue'
import HotelDetail from '../pages/HotelDetail.vue'
import Reports from '../pages/Reports.vue'
import Profile from '../pages/Profile.vue'
import AdminDashboard from '../pages/AdminDashboard.vue'
import Analytics from '../pages/Analytics.vue'
import AnalyticsDetail from '../pages/AnalyticsDetail.vue'
import Orders from '../pages/Orders.vue'
import Settings from '../pages/Settings.vue'
import Competitors from '../pages/Competitors.vue'
import Login from '../pages/Login.vue'
import ResetPassword from '../pages/ResetPassword.vue'
import VerifyEmail from '../pages/VerifyEmail.vue'
import AuthCallback from '../pages/AuthCallback.vue'
import { getAdminRouteRecords } from '../admin/featureMap.js'
import { getMe } from '../services/auth'

const routes: RouteRecordRaw[] = [
  { path: '/login', name: 'Login', component: Login },
  { path: '/reset-password', name: 'ResetPassword', component: ResetPassword },
  { path: '/verify-email', name: 'VerifyEmail', component: VerifyEmail },
  { path: '/auth/callback', name: 'AuthCallback', component: AuthCallback },
  { path: '/', name: 'Home', component: Home },
  { path: '/search', name: 'Search', component: Search },
  { path: '/monitors', name: 'MonitorList', component: MonitorList },
  { path: '/hotel/:id', name: 'HotelDetail', component: HotelDetail },
  { path: '/alerts', name: 'Alerts', component: () => import('../pages/Alerts.vue') },
  { path: '/reports', name: 'Reports', component: Reports },
  { path: '/profile', name: 'Profile', component: Profile },
  { path: '/admin', name: 'AdminDashboard', component: AdminDashboard, meta: { requiresAdmin: true, title: 'H5 管理后台' } },
  { path: '/analytics', name: 'Analytics', component: Analytics },
  { path: '/analytics/:hotelId', name: 'AnalyticsDetail', component: AnalyticsDetail },
  { path: '/orders', name: 'Orders', component: Orders },
  { path: '/settings', name: 'Settings', component: Settings },
  { path: '/competitors', name: 'Competitors', component: Competitors },
  ...getAdminRouteRecords(),
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

router.beforeEach(async (to) => {
  if (to.path === '/login' || to.path === '/reset-password' || to.path === '/verify-email') return true
  const token = localStorage.getItem('token')
  if (!token) {
    return { path: '/login', query: { redirect: to.fullPath } }
  }
  if (to.meta?.requiresAdmin) {
    try {
      const user = await getMe()
      if (user?.role === 'admin' || user?.role === 'super_admin') return true
      return { path: '/profile' }
    } catch {
      return { path: '/login', query: { redirect: to.fullPath } }
    }
  }
  return true
})

export default router
