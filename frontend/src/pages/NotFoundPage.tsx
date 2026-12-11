import { Link, useLocation } from 'react-router-dom'
import { PageMeta } from '../components/PageMeta'

export function NotFoundPage() {
  const location = useLocation()
  return (
    <section className="mx-auto max-w-xl py-8">
      <PageMeta
        title="Page not found | Front Row"
        description="This Front Row address does not match an events page, a booking page, or an account page."
        path={location.pathname}
        index={false}
      />
      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">404</p>
      <h1 className="mt-2 font-display text-4xl">This page is not on the ticket desk</h1>
      <p className="mt-3 text-muted">The address may be mistyped, or the page may have been removed.</p>
      <div className="mt-6 flex flex-wrap gap-4 text-sm font-semibold">
        <Link className="text-pine hover:underline" to="/">Back to Front Row</Link>
        <Link className="text-pine hover:underline" to="/login">Log in</Link>
      </div>
    </section>
  )
}
