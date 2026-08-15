import http from './http'

export async function getMonitorStatus(params?: { status?: 'all' | 'active' | 'paused'; includeTrend?: boolean }) {
  const res = await http.get('/api/monitor/status', {
    params: {
      status: params?.status,
      includeTrend: params?.includeTrend ? 1 : undefined,
    }
  })
  return res.data.statuses
}

export async function triggerRefresh(hotelId?: string) {
  const res = await http.post('/api/monitor/refresh', hotelId ? { hotelId } : {})
  return res.data
}

export async function getHistory(hotelId: string, days = 7) {
  const res = await http.get(`/api/monitor/history/${hotelId}`, { params: { days } })
  return res.data.records
}

export async function getMonitorDetail(
  hotelId: string,
  scope: 'today' | 'yesterday' | '7d' | 'future7d',
  slot?: string,
  recordId?: string,
) {
  const params: any = { scope }
  if (slot) params.slot = slot
  if (recordId) params.recordId = recordId
  const res = await http.get(`/api/monitor/detail/${hotelId}`, { params })
  return res.data
}

export async function getLatestJob(hotelId: string) {
  const res = await http.get(`/api/monitor/jobs/latest/${hotelId}`)
  return res.data.job
}

export async function saveMonitorDetailFeedback(
  hotelId: string,
  payload: { scope: 'today' | 'yesterday' | '7d' | 'future7d', feedback: 'like' | 'dislike', note?: string },
) {
  const res = await http.post(`/api/monitor/detail/${hotelId}/feedback`, payload)
  return res.data
}

export async function clearMonitorDetailFeedback(
  hotelId: string,
  scope: 'today' | 'yesterday' | '7d' | 'future7d',
) {
  const res = await http.delete(`/api/monitor/detail/${hotelId}/feedback`, { params: { scope } })
  return res.data
}

export async function getJobList(hotelId: string, limit = 10) {
  const res = await http.get('/api/monitor/jobs', { params: { hotelId, limit } })
  return res.data.jobs
}
