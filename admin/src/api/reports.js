import request from './request'

export const getDailyReport = (hotelId, params) => request.get(`/reports/daily/${hotelId}`, { params })
export const getWeeklyReport = (hotelId, params) => request.get(`/reports/weekly/${hotelId}`, { params })
export const getMonthlyReport = (hotelId, params) => request.get(`/reports/monthly/${hotelId}`, { params })
