import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, clearSession, loadSession, setUnauthorizedHandler } from '../api/client'
import type { User } from '../api/types'

interface AuthContextValue {
  user: User | null
  ready: boolean
  login: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const existing = loadSession()
  const [user, setUser] = useState<User | null>(existing?.user ?? null)
  const [ready] = useState(true)

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession()
      setUser(null)
    })
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    user,
    ready,
    async login(email, password) {
      const session = await api.login({ email, password })
      setUser(session.user)
    },
    async register(name, email, password) {
      await api.register({ name, email, password })
      const session = await api.login({ email, password })
      setUser(session.user)
    },
    logout() {
      clearSession()
      setUser(null)
    },
  }), [ready, user])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used within AuthProvider')
  return value
}
