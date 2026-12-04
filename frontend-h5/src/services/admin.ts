import http from './http'

export async function getUsers(params: { page?: number; limit?: number; plan?: string; q?: string; role?: string; active?: string }) {
  const res = await http.get('/api/admin/users', { params })
  return res.data
}

export async function getUserDetail(id: string) {
  const res = await http.get(`/api/admin/users/${id}/detail`)
  return res.data
}

export async function updateUserPlan(id: string, plan: string, months?: number) {
  const res = await http.patch(`/api/admin/users/${id}/plan`, { plan, months })
  return res.data
}

export async function updateUserRole(id: string, role: string) {
  const res = await http.patch(`/api/admin/users/${id}/role`, { role })
  return res.data
}

export async function grantUserCredits(id: string, payload: { points: number; bucket?: 'paid' | 'bonus'; note?: string }) {
  const res = await http.post(`/api/admin/users/${id}/credits/grant`, payload)
  return res.data
}

export async function sendUserResetPassword(id: string) {
  const res = await http.post(`/api/admin/users/${id}/send-reset-password`)
  return res.data
}

export async function changeUserPassword(id: string, payload: { newPassword: string }) {
  const res = await http.post(`/api/admin/users/${id}/change-password`, payload)
  return res.data
}

export async function setUserActive(id: string, isActive: boolean) {
  const res = await http.patch(`/api/admin/users/${id}/active`, { isActive })
  return res.data
}

export async function deleteUser(id: string) {
  const res = await http.delete(`/api/admin/users/${id}`)
  return res.data
}

export async function getAdminStats() {
  const res = await http.get('/api/admin/stats')
  return res.data
}

export async function getAdminOptions() {
  const res = await http.get('/api/admin/options')
  return res.data
}

export async function getGroups() {
  const res = await http.get('/api/admin/groups')
  return res.data
}

export async function createGroup(payload: { name: string; description?: string; defaultRole?: string; defaultPlan?: string }) {
  const res = await http.post('/api/admin/groups', payload)
  return res.data
}

export async function updateGroup(id: string, payload: { name?: string; description?: string; defaultRole?: string; defaultPlan?: string }) {
  const res = await http.patch(`/api/admin/groups/${id}`, payload)
  return res.data
}

export async function deleteGroup(id: string) {
  const res = await http.delete(`/api/admin/groups/${id}`)
  return res.data
}

export async function updateGroupMembers(id: string, payload: { action: 'add' | 'remove' | 'replace'; userIds: string[] }) {
  const res = await http.post(`/api/admin/groups/${id}/members`, payload)
  return res.data
}

export async function getPlans() {
  const res = await http.get('/api/admin/plans')
  return res.data
}

export async function updatePlanDef(
  code: string,
  payload: {
    name?: string
    description?: string
    enabled?: boolean
    creditCostMonthly?: number
    hotelLimit?: number
    instantScrapeDailyLimit?: number
    aiAdviceMonthlyLimit?: number
    monitorIntervalMin?: number
    stockFieldVisible?: boolean
    premiumCompareEnabled?: boolean
    competitorLimit?: number
    competitorCrossBrandEnabled?: boolean
    competitorChangeCooldownDays?: number
    alertActiveRuleLimit?: number
    alertCustomRuleEnabled?: boolean
    aiDailyReportEnabled?: boolean
    wecomBotLimit?: number
    wecomGroupNotifyEnabled?: boolean
    multiChannelEnabled?: boolean
    reportsAdvancedEnabled?: boolean
  }
) {
  const res = await http.patch(`/api/admin/plans/${code}`, payload)
  return res.data
}

export async function getPermissions() {
  const res = await http.get('/api/admin/permissions')
  return res.data
}

export async function updateRolePermissions(role: string, permissions: string[]) {
  const res = await http.patch(`/api/admin/permissions/${role}`, { permissions })
  return res.data
}

export async function setMonitorIntervalMinLimit(value: number) {
  const res = await http.patch('/api/admin/settings/monitor-interval-min', { value })
  return res.data
}

export async function getAdminMonitors(params?: { q?: string; city?: string; active?: string; page?: number; limit?: number }) {
  const res = await http.get('/api/admin/monitors', { params })
  return res.data
}

export async function getAdminMonitorDetail(hotelId: string) {
  const res = await http.get(`/api/admin/monitors/${hotelId}/detail`)
  return res.data
}

export async function getAdminMonitorSubscribers(hotelId: string) {
  const res = await http.get(`/api/admin/monitors/${hotelId}/subscribers`)
  return res.data
}

export async function triggerAdminMonitorRefresh(hotelId: string) {
  const res = await http.post(`/api/admin/monitors/${hotelId}/refresh`)
  return res.data
}

export async function getAdminCreditOrders(params?: { page?: number; limit?: number; status?: string; q?: string }) {
  const res = await http.get('/api/admin/credit-orders', { params })
  return res.data
}

export async function getAdminCreditRecharges(params?: { page?: number; limit?: number; status?: string; q?: string }) {
  const res = await http.get('/api/admin/credit-recharges', { params })
  return res.data
}

export async function reviewAdminCreditRecharge(id: string, payload: { action: 'approve' | 'reject'; adminNote?: string }) {
  const res = await http.post(`/api/admin/credit-recharges/${id}/review`, payload)
  return res.data
}

export async function getScrapeJobs(params?: { hotelId?: string; status?: string; errorCode?: string; source?: string; limit?: number; offset?: number }) {
  const res = await http.get('/api/admin/scrape-jobs', { params })
  return res.data
}

export async function getScrapeJobStats() {
  const res = await http.get('/api/admin/scrape-jobs/stats')
  return res.data
}

export async function runScrapeJobsOnce() {
  const res = await http.post('/api/admin/scrape-jobs/run-once')
  return res.data
}

export async function getAdminLogs(params?: { page?: number; limit?: number; action?: string; result?: string }) {
  const res = await http.get('/api/admin/logs', { params })
  return res.data
}

export async function getServiceLogs(params?: { service?: string; stream?: string; lines?: number }) {
  const res = await http.get('/api/admin/service-logs', { params })
  return res.data
}

export async function getSystemConfig() {
  const res = await http.get('/api/admin/config')
  return res.data
}

export async function saveSystemConfig(payload: Record<string, unknown>) {
  const res = await http.post('/api/admin/config', payload)
  return res.data
}

export async function getAiAdviceConfig() {
  const res = await http.get('/api/admin/ai-advice-config')
  return res.data
}

export interface AiFallbackEngine {
  provider?: string
  baseUrl: string
  model: string
  apiKey?: string // 留空 = 保持后台已存的原值
  timeoutMs?: number | null // 留空 = 继承主配置
  maxTokens?: number | null
}

export interface AiAdviceEnginePayload {
  enabled: boolean
  provider: string
  model: string
  baseUrl: string
  apiKey?: string // 留空 = 保持已存原值
  temperature: number
  maxTokens: number
  timeoutMs: number
  stream: boolean
  fallbackToRules: boolean
  outputMode: string
  fallbacks: AiFallbackEngine[]
  // 建议类型子配置（promptVersion 不在此处传，保留后台值）
  pointAdvice: { enabled: boolean; cacheTtlSec: number }
  rangeAdvice: { enabled: boolean; cacheTtlSec: number }
}

export async function saveAiAdviceConfig(payload: AiAdviceEnginePayload) {
  const res = await http.post('/api/admin/ai-advice-config', payload)
  return res.data
}

export async function getAiRuleConfig() {
  const res = await http.get('/api/admin/ai-rule-config')
  return res.data
}

export async function getMailConfig() {
  const res = await http.get('/api/admin/mail-config')
  return res.data
}

export async function getFuture7dConfig() {
  const res = await http.get('/api/admin/future7d-config')
  return res.data
}

export async function saveFuture7dConfig(payload: { enabled: boolean; hour: number; minute: number }) {
  const res = await http.post('/api/admin/future7d-config', payload)
  return res.data
}

// ---- 飞书机器人（自建应用对外共享）凭证管理 ----

export interface FeishuAppRow {
  id: string
  appId: string
  name: string
  appType: 'tenant' | 'isv'
  status: 'active' | 'invalid'
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | string
  lastConnectedAt: string | null
  lastError: string
  createdAt: string | null
  applink: string
}

export async function getFeishuApps(): Promise<{ apps: FeishuAppRow[] }> {
  const res = await http.get('/api/admin/feishu/apps')
  return res.data
}

export async function createFeishuApp(payload: { appId: string; appSecret: string; name: string }): Promise<{ app: FeishuAppRow }> {
  const res = await http.post('/api/admin/feishu/apps', payload)
  return res.data
}

export async function updateFeishuApp(id: string, payload: { name?: string; appSecret?: string; status?: 'active' | 'invalid' }): Promise<{ app: FeishuAppRow }> {
  const res = await http.put(`/api/admin/feishu/apps/${id}`, payload)
  return res.data
}

export async function deleteFeishuApp(id: string): Promise<{ ok: boolean }> {
  const res = await http.delete(`/api/admin/feishu/apps/${id}`)
  return res.data
}

export async function reconnectFeishuApp(id: string): Promise<{ ok: boolean; status?: string; error?: string }> {
  const res = await http.post(`/api/admin/feishu/apps/${id}/reconnect`)
  return res.data
}
