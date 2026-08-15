import http from './http'

export async function listReportDates(hotelId?: string) {
  const res = await http.get('/api/reports/list', { params: hotelId ? { hotelId } : {} })
  return res.data.dates || []
}

export async function getDailyReport(hotelId: string, date?: string) {
  const res = await http.get(`/api/reports/daily/${hotelId}`, { params: date ? { date } : {} })
  return res.data.report
}

export async function getWeeklyReport(hotelId: string) {
  const res = await http.get(`/api/reports/weekly/${hotelId}`)
  return res.data.report
}

export async function getMonthlyReport(hotelId: string) {
  const res = await http.get(`/api/reports/monthly/${hotelId}`)
  return res.data.report
}
