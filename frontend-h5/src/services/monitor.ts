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

export interface CompareMatrixRow {
  hotelId: string
  hotelName: string
  minPrice: number | null
  isMine: boolean
  rank?: number
  gap: { abs: number; pct: number } | null
}

export interface CompetitorEvent {
  hotelId: string
  hotelName: string
  scrapedAt: string
  from: number
  to: number
  diff: number
}

export interface RoomRow { name: string; minPrice: number | null; stock?: number | null; status?: string }

export async function getCompare(hotelId: string) {
  const res = await http.get(`/api/monitor/compare/${encodeURIComponent(hotelId)}`)
  return res.data as {
    matrix: CompareMatrixRow[]
    events: CompetitorEvent[]
    mySeries: Array<{ date: string; price: number | null }>
    competitorSeries: Record<string, Array<{ date: string; price: number }>>
    competitorRooms: Record<string, RoomRow[]>
    myRooms: RoomRow[]
    updatedAt?: string
  }
}

export async function getCompetitorCompare(hotelId: string, competitorHotelId: string) {
  const res = await http.get(`/api/monitor/compare/${encodeURIComponent(hotelId)}/competitor/${encodeURIComponent(competitorHotelId)}`)
  return res.data as {
    competitor: CompareMatrixRow | null
    series: Array<{ date: string; price: number }>
    mySeries: Array<{ date: string; price: number | null }>
    rooms: RoomRow[]
    roomCompare: Array<{ myRoom: string; myPrice: number | null; counterpartRoom: string; counterpartPrice: number | null; gap: number | null }>
  }
}
