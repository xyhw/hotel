import http from './http'

export async function getCreditOverview() {
  const res = await http.get('/api/credits/overview')
  return res.data
}

export async function createCreditRechargeRequest(payload: { points: number; channel?: string; note?: string }) {
  const res = await http.post('/api/credits/recharge-requests', payload)
  return res.data
}

export async function cancelCreditRechargeRequest(id: string) {
  const res = await http.post(`/api/credits/recharge-requests/${id}/cancel`)
  return res.data
}

export async function purchasePlanWithCredits(plan: string, months: number) {
  const res = await http.post('/api/credits/purchase-plan', { plan, months })
  return res.data
}
