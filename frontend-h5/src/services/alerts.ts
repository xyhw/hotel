import http from './http'

export type AlertStatus = 'pending' | 'processing' | 'resolved' | 'ignored' | 'expired'

export async function getAlerts(params?: {
  hotelId?: string
  type?: string
  unread?: boolean
  status?: AlertStatus
  severity?: 'low' | 'medium' | 'high'
  favorite?: boolean
  page?: number
  limit?: number
}) {
  const res = await http.get('/api/alerts', { params })
  return res.data || { alerts: [], unreadCount: 0, pendingCount: 0 }
}

export async function getAlertSummary(params?: {
  hotelId?: string
  type?: string
  severity?: 'low' | 'medium' | 'high'
  favorite?: boolean
}) {
  const res = await http.get('/api/alerts/summary', { params })
  return res.data || {
    total: 0,
    unreadCount: 0,
    pendingCount: 0,
    resolvedCount: 0,
    ignoredCount: 0,
    favoriteCount: 0,
  }
}

export async function markRead(ids?: string[]) {
  const res = await http.patch('/api/alerts/read', ids?.length ? { ids } : {})
  return res.data
}

export async function updateAlertStatus(id: string, status: AlertStatus, note = '') {
  const res = await http.patch(`/api/alerts/${id}/status`, { status, note })
  return res.data
}

export async function noteAlert(id: string, payload: { note?: string; noteTag?: string }) {
  const res = await http.patch(`/api/alerts/${id}/note`, payload || {})
  return res.data
}

export async function ignoreAlert(id: string, payload: { reason?: string; note?: string }) {
  const res = await http.patch(`/api/alerts/${id}/ignore`, payload || {})
  return res.data
}

export async function favoriteAlert(id: string, favorite: boolean) {
  const res = await http.patch(`/api/alerts/${id}/favorite`, { favorite })
  return res.data
}

export async function ignoreAlertsBatch(ids: string[]) {
  const res = await http.patch('/api/alerts/ignore-batch', { ids })
  return res.data
}

export async function getAlertRules(params?: { enabled?: boolean; scope?: 'global' | 'hotel'; metric?: string }) {
  const res = await http.get('/api/alerts/rules', { params })
  return res.data.rules || []
}

export async function createAlertRule(payload: any) {
  const res = await http.post('/api/alerts/rules', payload)
  return res.data.rule
}

export async function updateAlertRule(id: string, payload: any) {
  const res = await http.patch(`/api/alerts/rules/${id}`, payload)
  return res.data.rule
}

export async function deleteAlertRule(id: string) {
  const res = await http.delete(`/api/alerts/rules/${id}`)
  return res.data
}
