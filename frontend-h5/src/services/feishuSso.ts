// frontend-h5/src/services/feishuSso.ts
// 飞书网页应用 JSSDK 免登（2026-10-27）。
//
// 用途：让「固定入口」（工作台应用 / 固定 URL）在飞书客户端内打开时自动识别身份，
// 不再依赖机器人消息里动态签发的免密 token。
//
// 链路：window.h5sdk.ready → tt.requestAccess（低版本降级 requestAuthCode）拿 code
//      → POST /api/auth/feishu-sso → 换到 JWT。
//
// 三条硬性约束：
//   ① 仅在飞书客户端内触发（UA 含 Feishu/Lark），外部浏览器一律不调
//   ② 全流程超时兜底，绝不阻塞首屏渲染
//   ③ 任何异常都吞掉（登录失败降级为未登录，用户回落到机器人「登录」指令取链接）

import { getStoredAuthToken, saveAuthToken } from '../../../shared/authToken.mjs'
import http from './http'

// 应用 App ID（公开信息，非密钥）
const APP_ID = (import.meta as any).env?.VITE_FEISHU_APP_ID || 'cli_aa5af0cc89f81ccf'
// 官方 H5 JSSDK（顺序尝试，任一成功即可）
const JSSDK_URLS = [
  'https://lf1-cdn-tos.bytegoofy.com/goofy/lark/op/h5-js-sdk-1.5.31.js',
  'https://lf-scm-cn.feishucdn.com/lark/op/h5-js-sdk-1.5.31.js',
]
const READY_TIMEOUT_MS = 1500
const SSO_TIMEOUT_MS = 4000

function isFeishuEnv(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Feishu|Lark/i.test(navigator.userAgent || '')
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script')
    el.src = src
    el.async = true
    el.onload = () => resolve()
    el.onerror = () => reject(new Error(`JSSDK 加载失败: ${src}`))
    document.head.appendChild(el)
  })
}

async function ensureJssdk(): Promise<any> {
  const w = window as any
  if (w.h5sdk) return w.h5sdk
  for (const url of JSSDK_URLS) {
    try {
      await loadScript(url)
      if ((window as any).h5sdk) return (window as any).h5sdk
    } catch {
      // 换下一个 CDN
    }
  }
  throw new Error('JSSDK 不可用（非飞书客户端或网络受限）')
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 超时`)), ms)
    p.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

// 等 h5sdk 就绪（飞书客户端注入后才会 ready）
function waitReady(h5sdk: any): Promise<void> {
  return withTimeout(
    new Promise<void>((resolve, reject) => {
      try {
        h5sdk.ready(() => resolve())
      } catch (err: any) {
        reject(new Error(err?.message || 'h5sdk.ready 调用失败'))
      }
    }),
    READY_TIMEOUT_MS,
    'JSSDK 初始化',
  )
}

// 取预授权码：requestAccess 优先，errno=103（客户端版本低）降级 requestAuthCode
function requestCode(tt: any): Promise<string> {
  return withTimeout(
    new Promise<string>((resolve, reject) => {
      const fallback = () => {
        if (typeof tt.requestAuthCode !== 'function') {
          reject(new Error('客户端版本过低，不支持网页应用免登'))
          return
        }
        tt.requestAuthCode({
          appId: APP_ID,
          success: (res: any) => (res?.code ? resolve(res.code) : reject(new Error('未返回授权码'))),
          fail: (e: any) => reject(new Error(e?.errString || '授权码获取失败')),
        })
      }
      if (typeof tt.requestAccess !== 'function') {
        fallback()
        return
      }
      tt.requestAccess({
        appID: APP_ID,
        scopeList: [],
        success: (res: any) => (res?.code ? resolve(res.code) : reject(new Error('未返回授权码'))),
        fail: (e: any) => {
          // 103 = 客户端不支持 requestAccess，需要降级到 requestAuthCode
          if (Number(e?.errno) === 103) fallback()
          else reject(new Error(e?.errString || '免登授权失败'))
        },
      })
    }),
    SSO_TIMEOUT_MS,
    '免登授权',
  )
}

/**
 * 尝试飞书 JSSDK 免登。
 * @param opts.force 为 true 时即使已有 token 也重新走（调试用）
 * @returns 是否成功登录
 */
export async function tryFeishuSsoLogin(opts: { force?: boolean } = {}): Promise<boolean> {
  try {
    if (typeof window === 'undefined') return false
    if (!opts.force && getStoredAuthToken()) return false // 已有登录态，无需免登
    if (!isFeishuEnv()) return false // 外部浏览器不触发

    const h5sdk = await ensureJssdk()
    await waitReady(h5sdk)
    const tt = (window as any).tt
    if (!tt) throw new Error('tt 桥接不可用')

    const code = await requestCode(tt)
    const res = await withTimeout(
      http.post('/api/auth/feishu-sso', { code }),
      SSO_TIMEOUT_MS,
      '服务端免登',
    )
    const token = (res as any)?.data?.token
    if (!token) return false
    saveAuthToken(token)
    return true
  } catch {
    // 免登失败是正常降级路径（客户端版本低/用户拒绝/未绑定），不影响正常登录
    return false
  }
}
