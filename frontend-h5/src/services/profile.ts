import http from './http'

export async function getProfile() {
  const res = await http.get('/api/auth/me')
  return res.data as {
    id: string
    username: string
    email?: string
    emailVerified?: boolean
    nickname: string
    avatarUrl?: string
    role?: string
    plan?: string
    planExpiry?: string
    planActive?: boolean
    hotelLimit?: number
    competitorManageEnabled?: boolean
    authProviders?: string[]
  }
}

export async function updateProfile(payload: any) {
  const res = await http.patch('/api/auth/profile', payload)
  return res.data
}

export async function updateEmail(email: string) {
  const res = await http.patch('/api/auth/email', { email })
  return res.data
}

export async function sendEmailVerification() {
  const res = await http.post('/api/auth/send-email-verification')
  return res.data
}

export async function verifyEmail(token: string) {
  const res = await http.post('/api/auth/verify-email', { token })
  return res.data
}

export async function updatePassword(currentPassword: string, newPassword: string) {
  const res = await http.patch('/api/auth/password', { currentPassword, newPassword })
  return res.data
}
