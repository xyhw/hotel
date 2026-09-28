// frontend-h5/src/store/hotelContext.ts
// 跨页面共享的当前主酒店上下文（首页 / 我的酒店 / 竞争圈 同步联动）
import { ref } from 'vue'

const STORAGE_KEY = 'hotelradar_current_hotel_id'

function getInitialHotelId(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export const currentHotelId = ref<string>(getInitialHotelId())

export function setCurrentHotelId(hotelId: string) {
  const normalized = String(hotelId || '').trim()
  currentHotelId.value = normalized
  try {
    if (normalized) {
      window.localStorage.setItem(STORAGE_KEY, normalized)
    } else {
      window.localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // 忽略 localStorage 异常
  }
}
