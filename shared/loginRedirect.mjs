export function normalizeRelativeRedirect(raw, fallback = '/') {
  const value = String(raw || '').trim()
  if (!value.startsWith('/')) return fallback
  if (value.startsWith('/login')) return fallback
  return value
}

export function buildLoginRedirectPath(currentPath = '/', loginPath = '/login') {
  const normalizedLogin = String(loginPath || '/login').startsWith('/') ? String(loginPath || '/login') : '/login'
  const normalizedCurrent = String(currentPath || '').startsWith('/login')
    ? normalizedLogin
    : normalizeRelativeRedirect(currentPath, '/')
  if (normalizedCurrent === normalizedLogin) return normalizedLogin
  return `${normalizedLogin}?redirect=${encodeURIComponent(normalizedCurrent)}`
}
