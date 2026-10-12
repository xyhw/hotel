// frontend-h5/src/services/ctrip.ts
// 「我的-携程账号绑定」API 客户端（T7）
// 后端：backend/src/routes/ctrip.mjs（用户端，只能操作当前登录用户自己的会话）
import http from './http'

export type CtripSessionStatus = 'unbound' | 'active' | 'expired' | 'rebinding'

export interface CtripSessionInfo {
  /** unbound=从未绑定 | active=有效 | expired=已失效 | rebinding=绑定/重绑进行中 */
  status: CtripSessionStatus
  lastLoginAt: string | null
  lastNotifyAt: string | null
  /** 是否有企微机器人私聊身份（二维码送达通道） */
  hasPushTarget: boolean
  /** 全局登录/检测流程互斥中（可能是他人的流程，发起绑定会 409） */
  loginFlowBusy: boolean
  binding: { state: string; startedAt: string | null; finishedAt: string | null; reason: string }
}

export interface CtripProbeResult {
  ok: boolean
  state: 'logged_in' | 'login_wall' | 'error' | string
  reason: string
}

export async function getMyCtripSession(): Promise<CtripSessionInfo> {
  const res = await http.get<CtripSessionInfo>('/api/ctrip/session')
  return res.data
}

/** 发起绑定/重新绑定：二维码经企微机器人私聊推送，本接口立即返回 */
export async function bindMyCtrip(): Promise<{ ok: boolean; status: string }> {
  const res = await http.post('/api/ctrip/bind', {}, { timeout: 15_000 })
  return res.data
}

/** 检测登录态是否有效（后端开浏览器实测，约 10-20s，超时放宽到 90s） */
export async function probeMyCtrip(): Promise<CtripProbeResult> {
  const res = await http.post('/api/ctrip/probe', null, { timeout: 90_000 })
  return res.data
}
