import { lazy, Suspense, type ReactNode } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { PageFallback } from './components/PageMeta'
import { ProtectedRoute } from './components/ProtectedRoute'

const HomePage = lazy(() => import('./pages/HomePage').then((module) => ({ default: module.HomePage })))
const EventPage = lazy(() => import('./pages/EventPage').then((module) => ({ default: module.EventPage })))
const BookingsPage = lazy(() => import('./pages/BookingsPage').then((module) => ({ default: module.BookingsPage })))
const AdminPage = lazy(() => import('./pages/AdminPage').then((module) => ({ default: module.AdminPage })))
const LoginPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.LoginPage })))
const RegisterPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.RegisterPage })))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((module) => ({ default: module.NotFoundPage })))

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Suspended><HomePage /></Suspended>} />
        <Route path="/events/:code" element={<ProtectedRoute><Suspended><EventPage /></Suspended></ProtectedRoute>} />
        <Route path="/login" element={<Suspended><LoginPage /></Suspended>} />
        <Route path="/register" element={<Suspended><RegisterPage /></Suspended>} />
        <Route path="/bookings" element={<ProtectedRoute><Suspended><BookingsPage /></Suspended></ProtectedRoute>} />
        <Route path="/admin" element={<ProtectedRoute admin><Suspended><AdminPage /></Suspended></ProtectedRoute>} />
        <Route path="*" element={<Suspended><NotFoundPage /></Suspended>} />
      </Route>
    </Routes>
  )
}

function Suspended({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>
}
