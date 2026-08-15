import request from './request'

// 预警记录
export const getAlerts = (params) => request.get('/alerts', { params })
export const markReadAlerts = (ids) => request.patch('/alerts/read', ids?.length ? { ids } : {})
export const updateAlertStatus = (id, status, note = '') => request.patch(`/alerts/${id}/status`, { status, note })
export const noteAlert = (id, payload) => request.patch(`/alerts/${id}/note`, payload)
export const ignoreAlert = (id, payload) => request.patch(`/alerts/${id}/ignore`, payload)
export const favoriteAlert = (id, favorite) => request.patch(`/alerts/${id}/favorite`, { favorite })
export const ignoreAlertsBatch = (ids) => request.patch('/alerts/ignore-batch', { ids })

// 预警规则
export const getAlertRules = (params) => request.get('/alerts/rules', { params })
export const createAlertRule = (data) => request.post('/alerts/rules', data)
export const updateAlertRule = (id, data) => request.patch(`/alerts/rules/${id}`, data)
export const deleteAlertRule = (id) => request.delete(`/alerts/rules/${id}`)
