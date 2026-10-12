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

// B4 套餐对比卡数据源：三档全量套餐定义（GET /api/credits/plans，17 字段）
export interface PlanDefinitionInfo {
  code: string
  name: string
  description?: string
  creditCostMonthly?: number
  [key: string]: any
}

export async function getPlanDefinitions() {
  const res = await http.get('/api/credits/plans')
  return (res.data?.plans || []) as PlanDefinitionInfo[]
}
