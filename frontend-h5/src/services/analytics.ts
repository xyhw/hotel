import http from './http'

export async function getMonitorStatus() {
  const res = await http.get('/api/monitor/status')
  return res.data.statuses || []
}
