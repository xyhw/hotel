import axios from 'axios'
import { buildLoginRedirectPath } from '../../../shared/loginRedirect.mjs'
import { clearAuthToken, getStoredAuthToken } from '../../../shared/authToken.mjs'

const request = axios.create({
  baseURL: '/api',
  timeout: 15000
})

// 请求拦截器
request.interceptors.request.use(
  config => {
    const token = getStoredAuthToken()
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  },
  error => Promise.reject(error)
)

// 响应拦截器
request.interceptors.response.use(
  response => response.data,
  error => {
    const status = Number(error.response?.status || 0)
    const msg = error.response?.data?.error || error.message || '请求失败'
    if (status === 401) {
      clearAuthToken()
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        const currentPath = `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`
        window.location.replace(buildLoginRedirectPath(currentPath))
      }
    }
    const normalized = new Error(msg)
    normalized.status = status
    normalized.payload = error.response?.data || null
    return Promise.reject(normalized)
  }
)

export default request
