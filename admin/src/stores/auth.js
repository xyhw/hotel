import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getMe } from '../api/auth'
import { clearAuthToken, getStoredAuthToken, saveAuthToken } from '../../../shared/authToken.mjs'

export const useAuthStore = defineStore('auth', () => {
  const token = ref(getStoredAuthToken())
  const user = ref(null)

  function setToken(t) {
    token.value = t
    saveAuthToken(t)
  }

  function logout() {
    token.value = ''
    user.value = null
    clearAuthToken()
  }

  async function fetchUser() {
    try {
      user.value = await getMe()
    } catch (e) {
      logout()
    }
  }

  return { token, user, setToken, logout, fetchUser }
})
