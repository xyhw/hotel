export const AUTH_TOKEN_KEY = 'token'
export const LEGACY_ADMIN_TOKEN_KEY = 'admin_token'

function canUseStorage(storage) {
  return storage && typeof storage.getItem === 'function'
}

export function getStoredAuthToken(storage = globalThis?.localStorage) {
  if (!canUseStorage(storage)) return ''
  return String(
    storage.getItem(AUTH_TOKEN_KEY)
    || storage.getItem(LEGACY_ADMIN_TOKEN_KEY)
    || ''
  )
}

export function saveAuthToken(token, storage = globalThis?.localStorage) {
  if (!canUseStorage(storage) || !token) return
  storage.setItem(AUTH_TOKEN_KEY, token)
  storage.removeItem(LEGACY_ADMIN_TOKEN_KEY)
}

export function clearAuthToken(storage = globalThis?.localStorage) {
  if (!canUseStorage(storage)) return
  storage.removeItem(AUTH_TOKEN_KEY)
  storage.removeItem(LEGACY_ADMIN_TOKEN_KEY)
}
