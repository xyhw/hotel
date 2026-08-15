import http from './http'

export async function getAiAdviceOverview(refresh = false) {
  const res = await http.get('/api/ai-advice/overview', { params: refresh ? { refresh: 1 } : {} })
  return res.data
}

export async function getAiAdviceDetail(hotelId: string, refresh = false) {
  const res = await http.get(`/api/ai-advice/${hotelId}`, { params: refresh ? { refresh: 1 } : {} })
  return res.data
}

export async function saveAiAdviceFeedback(hotelId: string, payload: { feedback: 'like' | 'dislike', note?: string }) {
  const res = await http.post(`/api/ai-advice/${hotelId}/feedback`, payload)
  return res.data
}

export async function clearAiAdviceFeedback(hotelId: string) {
  const res = await http.delete(`/api/ai-advice/${hotelId}/feedback`)
  return res.data
}
