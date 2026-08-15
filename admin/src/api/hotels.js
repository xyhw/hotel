import request from './request'

export const searchHotels = (params) => request.get('/hotels/search', { params })
export const getMonitorList = () => request.get('/hotels/monitor')
export const addMonitor = (data) => request.post('/hotels/monitor', data)
export const deleteMonitor = (hotelId) => request.delete(`/hotels/monitor/${hotelId}`)
export const getMonitorStatus = () => request.get('/monitor/status')
export const getMonitorHistory = (hotelId, params) => request.get(`/monitor/history/${hotelId}`, { params })
export const triggerRefresh = (data) => request.post('/monitor/refresh', data)
