import http from './http'

// B4 门控数据源：/api/auth/me 下发的 17 字段 entitlements（后端已做过期结算，过期付费档按 free）
export interface ProfileEntitlements {
  code?: string
  hotelLimit?: number
  monitorIntervalMin?: number
  competitorLimit?: number
  competitorCrossBrandEnabled?: boolean
  competitorChangeCooldownDays?: number
  instantScrapeDailyLimit?: number
  stockFieldVisible?: boolean
  premiumCompareEnabled?: boolean
  alertActiveRuleLimit?: number
  alertCustomRuleEnabled?: boolean
  aiAdviceMonthlyLimit?: number
  aiDailyReportEnabled?: boolean
  wecomBotLimit?: number
  wecomGroupNotifyEnabled?: boolean
  multiChannelEnabled?: boolean
  reportsAdvancedEnabled?: boolean
}

export async function getProfile() {
  const res = await http.get('/api/auth/me')
  return res.data as {
    id: string
    username: string
    email?: string
    emailVerified?: boolean
    nickname: string
    avatarUrl?: string
    phone?: string
    role?: string
    plan?: string
    planExpiry?: string
    planActive?: boolean
    hotelLimit?: number
    entitlements?: ProfileEntitlements
    authProviders?: string[]
  }
}

export async function updateProfile(payload: any) {
  const res = await http.patch('/api/auth/profile', payload)
  return res.data
}

export async function updateEmail(email: string) {
  const res = await http.patch('/api/auth/email', { email })
  return res.data
}

export async function sendEmailVerification() {
  const res = await http.post('/api/auth/send-email-verification')
  return res.data
}

export async function verifyEmail(token: string) {
  const res = await http.post('/api/auth/verify-email', { token })
  return res.data
}

export async function updatePassword(currentPassword: string, newPassword: string) {
  const res = await http.patch('/api/auth/password', { currentPassword, newPassword })
  return res.data
}

// ---- 告警通知配置(企微群机器人) ----
export interface NotificationConfig {
  alertPushMode: 'private' | 'both'
  scrapeNotifyMode?: 'every' | 'daily' | 'alerts_only'
  aibotBotCount?: number
  aibotActiveCount?: number
}

export async function getNotificationConfig(): Promise<NotificationConfig> {
  const res = await http.get('/api/auth/me/notification-config')
  return res.data
}

export async function updateNotificationConfig(payload: {
  alertPushMode?: 'private' | 'both'
  scrapeNotifyMode?: 'every' | 'daily' | 'alerts_only'
}): Promise<NotificationConfig & { ok?: boolean }> {
  const res = await http.patch('/api/auth/me/notification-config', payload)
  return res.data
}

