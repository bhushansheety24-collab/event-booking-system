import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-2 text-sm font-medium transition-colors ${isActive ? 'bg-pine text-white' : 'text-ink hover:bg-paper'}`

export function Layout() {
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  const authScreen = pathname === '/login' || pathname === '/register'

  return (
    <div className={`flex min-h-screen flex-col ${authScreen ? 'auth-shell' : ''}`}>
      <header className="border-b border-line bg-card/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <NavLink to="/" className="flex items-center gap-2.5 font-display text-2xl tracking-tight text-ink">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-pine text-paper" aria-hidden="true">
              <Mark />
            </span>
            Front Row
          </NavLink>
          <nav className="flex flex-wrap items-center gap-2" aria-label="Main">
            {user ? (
              <>
                <NavLink to="/" className={linkClass} end>Events</NavLink>
                <NavLink to="/bookings" className={linkClass}>My bookings</NavLink>
                {user.role === 'admin' ? <NavLink to="/admin" className={linkClass}>Admin</NavLink> : null}
                <span className="px-2 text-sm text-muted">{user.name}</span>
                <button type="button" className="rounded-lg px-3 py-2 text-sm font-medium hover:bg-black/5" onClick={logout}>
                  Log out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={linkClass}>Log in</NavLink>
                <NavLink to="/register" className={linkClass}>Register</NavLink>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className={`mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-8 sm:px-6 sm:py-10 ${authScreen ? 'justify-center py-12 sm:py-16' : ''}`}>
        <Outlet />
      </main>
      <footer className="mt-auto border-t border-line bg-card/70">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="leading-6 text-muted">Front Row sells tickets for live events. Prices are in rupees.</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2 font-medium">
            <Link className="text-pine underline-offset-4 hover:underline" to="/">Events</Link>
            <Link className="text-pine underline-offset-4 hover:underline" to="/login">Log in</Link>
            <Link className="text-pine underline-offset-4 hover:underline" to="/register">Register</Link>
            {user ? <Link className="text-pine underline-offset-4 hover:underline" to="/bookings">My bookings</Link> : null}
            {user?.role === 'admin' ? <Link className="text-pine underline-offset-4 hover:underline" to="/admin">Admin</Link> : null}
          </nav>
        </div>
      </footer>
    </div>
  )
}

function Mark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path fill="currentColor" d="M4 8h16v1.5c-1.1.4-1.8 1.4-1.8 2.5s.7 2.1 1.8 2.5V16H4v-1.5c1.1-.4 1.8-1.4 1.8-2.5S5.1 9.9 4 9.5V8z" />
    </svg>
  )
}
