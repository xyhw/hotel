// frontend-h5/src/services/aibot.ts
// 智能机器人(集团级) + 群绑定(一店一群)API 客户端。
// 后端约定:所有响应脱敏,Secret/明文口令只在创建/重新生成时一次性返回。
import http from './http'

export interface AibotBotInfo {
  id: string
  label: string
  botIdMasked: string
  shareLink: string
  status: 'active' | 'invalid'
  /** 组织共享机器人:超管配置一次,全组织可用 */
  shared: boolean
  /** 当前账号可否修改/删除(owner 或管理员) */
  canManage: boolean
  lastConnectedAt: string | null
  lastError: string
  createdAt: string | null
  /** 平台:wecom(企微智能机器人) | feishu(飞书对外共享应用机器人) */
  platform?: 'wecom' | 'feishu'
  /** 飞书机器人唤起链接(Applink,仅 platform=feishu 时存在):点击直接打开与机器人的单聊 */
  applink?: string
  /** 企微机器人所属分组名(组织共享/分组隔离场景下后端返回) */
  groupName?: string
}

export interface AibotBindingInfo {
  id: string
  hotelId: string
  hotelName: string
  status: 'pending' | 'active' | 'invalid'
  chatid: string
  webhookKeyBound: boolean
  webhookKeyMasked: string
  alertMode: 'private' | 'both' | null
  botLabel: string
  codeAlive: boolean
  codeExpireAt: string | null
  activatedAt: string | null
  lastMsgAt: string | null
  lastError: string
}

export interface HotelBindingRow {
  hotelId: string
  hotelName: string
  isActive: boolean
  binding: AibotBindingInfo | null
}

// ---- 机器人凭证 ----

export async function listBots(): Promise<AibotBotInfo[]> {
  const res = await http.get('/api/aibot/bots')
  return res.data.bots as AibotBotInfo[]
}

export async function addBot(payload: { botId: string; botSecret: string; label?: string; shareLink?: string; shared?: boolean }): Promise<AibotBotInfo> {
  const res = await http.post('/api/aibot/bots', payload)
  return res.data.bot as AibotBotInfo
}

export async function updateBot(id: string, payload: { botSecret?: string; label?: string; shareLink?: string; shared?: boolean }): Promise<AibotBotInfo> {
  const res = await http.patch(`/api/aibot/bots/${id}`, payload)
  return res.data.bot as AibotBotInfo
}

export async function deleteBot(id: string): Promise<void> {
  await http.delete(`/api/aibot/bots/${id}`)
}

// ---- 群绑定(一店一群) ----

export async function listHotelBindings(): Promise<{ hotels: HotelBindingRow[]; bots: AibotBotInfo[]; hasSharedBot: boolean }> {
  const res = await http.get('/api/aibot/bindings')
  return {
    hotels: res.data.hotels as HotelBindingRow[],
    bots: res.data.bots as AibotBotInfo[],
    hasSharedBot: res.data.hasSharedBot === true,
  }
}

export interface CreateBindingResult {
  binding: AibotBindingInfo
  code: string
  expireAt: string
  guide: string
}

export async function createBinding(payload: { hotelId: string; webhookKey?: string; botId?: string }): Promise<CreateBindingResult> {
  const res = await http.post('/api/aibot/bindings', payload)
  return res.data as CreateBindingResult
}

export async function regenerateBindingCode(id: string): Promise<CreateBindingResult> {
  const res = await http.post(`/api/aibot/bindings/${id}/code`)
  return res.data as CreateBindingResult
}

/** 设置/清除群 webhook(空串=清除);支持完整地址或裸 36 位 key */
export async function updateBindingWebhook(id: string, webhookKey: string): Promise<AibotBindingInfo> {
  const res = await http.patch(`/api/aibot/bindings/${id}/webhook`, { webhookKey })
  return res.data.binding as AibotBindingInfo
}

/** 连通性自验证:向该绑定群发一条测试消息,群内亲见即说明打通 */
export async function testBindingWebhook(id: string): Promise<{ ok: boolean; message?: string }> {
  const res = await http.post(`/api/aibot/bindings/${id}/webhook/test`)
  return res.data
}

export async function deleteBinding(id: string): Promise<void> {
  await http.delete(`/api/aibot/bindings/${id}`)
}

export async function getAlertPushMode(): Promise<'private' | 'both'> {
  const res = await http.get('/api/aibot/alert-mode')
  return res.data.mode
}

export async function setAlertPushMode(mode: 'private' | 'both'): Promise<void> {
  await http.patch('/api/aibot/alert-mode', { mode })
}

export async function setBindingAlertMode(id: string, mode: 'private' | 'both' | null): Promise<AibotBindingInfo> {
  const res = await http.patch(`/api/aibot/bindings/${id}/alert-mode`, { mode })
  return res.data.binding as AibotBindingInfo
}

// ---- 单聊身份配对（人视角）----
export async function listIdentityBots(): Promise<AibotBotInfo[]> {
  const res = await http.get('/api/aibot/identity/bots')
  return res.data.bots as AibotBotInfo[]
}

// 生成单聊配对口令：企微传机器人安全视图中的 Mongo _id；飞书传飞书应用的 Mongo _id(或 appId)与 platform。
export async function generateIdentityCode(
  botDbId?: string,
  platform: 'wecom' | 'feishu' = 'wecom',
): Promise<{ code: string; expireAt: string; platform: 'wecom' | 'feishu'; applink?: string }> {
  const res = await http.post('/api/aibot/identity/code', { id: botDbId, platform })
  return res.data
}

export interface AibotIdentityInfo {
  id: string
  /** 平台:wecom | feishu */
  platform: 'wecom' | 'feishu'
  botRef: string
  feishuAppRef: string
  wecomUserid: string
  feishuOpenId: string
  label: string
  status: 'pending' | 'active'
  boundAt: string | null
}

export async function getIdentities(): Promise<{ identities: AibotIdentityInfo[] }> {
  const res = await http.get('/api/aibot/identities')
  return res.data
}

export async function deleteIdentity(id: string): Promise<void> {
  await http.delete(`/api/aibot/identities/${id}`)
}