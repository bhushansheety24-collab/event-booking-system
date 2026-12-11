import { lazy, Suspense } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { organizationSchema, PageFallback, PageMeta, websiteSchema } from '../components/PageMeta'

const EventsPage = lazy(() => import('./EventsPage').then((module) => ({ default: module.EventsPage })))

export function HomePage() {
  const { user } = useAuth()
  if (!user) return <Landing />
  return (
    <Suspense fallback={<PageFallback>Loading events…</PageFallback>}>
      <EventsPage />
    </Suspense>
  )
}

function Landing() {
  return (
    <section className="grid gap-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
      <PageMeta
        title="Front Row — Book concert, theatre, sports, and conference tickets"
        description="Front Row lists upcoming concerts, theatre, sports, and conferences. Create an account to reserve seats and cancel before the event starts."
        path="/"
        jsonLd={[organizationSchema(), websiteSchema()]}
      />
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">Ticket desk</p>
        <h1 className="mt-2 max-w-xl font-display text-4xl leading-tight sm:text-5xl">Book tickets for live events</h1>
        <p className="mt-4 max-w-xl text-lg text-muted">
          Front Row keeps the seat count, the price at the moment you book, and a record you can cancel before the event begins.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link className="inline-flex items-center justify-center rounded-lg bg-pine px-4 py-2.5 text-sm font-semibold text-white hover:bg-pine-dark" to="/login">
            Log in
          </Link>
          <Link className="inline-flex items-center justify-center rounded-lg border border-line bg-card px-4 py-2.5 text-sm font-semibold text-ink hover:bg-paper" to="/register">
            Create an account
          </Link>
        </div>
      </div>
      <ul className="space-y-4 rounded-2xl border border-line bg-card p-6">
        <li>
          <h2 className="font-display text-2xl">Upcoming events</h2>
          <p className="mt-1 text-sm text-muted">Concerts, conferences, sports, and theatre that have not started.</p>
        </li>
        <li>
          <h2 className="font-display text-2xl">A price that stays put</h2>
          <p className="mt-1 text-sm text-muted">Your booking stores the ticket price from the moment it is confirmed.</p>
        </li>
        <li>
          <h2 className="font-display text-2xl">Cancel before the start</h2>
          <p className="mt-1 text-sm text-muted">The guest who booked can return the seats until the event begins.</p>
        </li>
      </ul>
    </section>
  )
}
