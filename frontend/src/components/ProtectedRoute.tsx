import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { PageMeta } from './PageMeta'

export function ProtectedRoute({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const { user, ready } = useAuth()
  const location = useLocation()

  if (!ready) return <p className="text-muted">Loading your session…</p>
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (admin && user.role !== 'admin') {
    return (
      <section className="rounded-2xl border border-line bg-card p-6">
        <PageMeta
          title="Admins only | Front Row"
          description="Only an administrator can manage events on Front Row."
          path="/admin"
          index={false}
        />
        <h1 className="font-display text-3xl">Admins only</h1>
        <p className="mt-2 text-muted">Your account cannot manage events. The server enforces the same rule.</p>
      </section>
    )
  }
  return children
}
