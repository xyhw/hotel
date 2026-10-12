import request from './request'

// 管理后台「携程登录」接口（T1 形态 A）
export const getCtripLoginOptions = () => request.get('/admin/ctrip/options')
export const startCtripLogin = (data) => request.post('/admin/ctrip/login', data)
export const getCtripLoginStatus = () => request.get('/admin/ctrip/status')
// 慢探测（打开浏览器验证登录态，约 10~20s）：覆盖 request 默认 15s 超时
export const probeCtripLogin = () => request.post('/admin/ctrip/probe', null, { timeout: 90000 })
