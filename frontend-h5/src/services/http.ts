import axios from 'axios'
import { buildLoginRedirectPath } from '../../../shared/loginRedirect.mjs'
import { clearAuthToken, getStoredAuthToken } from '../../../shared/authToken.mjs'

const http = axios.create({
  // 默认走同源，配合 vite server.proxy 转发 /api 到后端
  baseURL: import.meta.env.VITE_API_BASE || '/',
  timeout: 10000
})

http.interceptors.request.use((config) => {
  const token = getStoredAuthToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

http.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = Number(err?.response?.status || 0)
    const msg = err?.response?.data?.error || err.message || '请求失败'
    if (status === 401) {
      clearAuthToken()
      if (typeof window !== 'undefined') {
        const path = window.location.pathname || '/'
        const currentPath = `${path}${window.location.search || ''}${window.location.hash || ''}`
        const isAuthPage = path === '/login' || path === '/reset-password' || path === '/verify-email'
        if (!isAuthPage) {
          window.location.replace(buildLoginRedirectPath(currentPath))
        }
      }
    }
    const normalized = new Error(msg)
    normalized.status = status
    normalized.payload = err?.response?.data || null
    return Promise.reject(normalized)
  }
)

export default http
