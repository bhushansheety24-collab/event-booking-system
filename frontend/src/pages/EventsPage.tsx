import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import { CATEGORIES, type EventItem } from '../api/types'
import { useAuth } from '../auth/AuthProvider'
import { BookingDialog } from '../components/BookingDialog'
import { PageMeta } from '../components/PageMeta'
import { Button, Notice, SkeletonGrid, inputClass } from '../components/ui'
import { formatMoney, formatWhen, hasStarted } from '../lib/format'
import { categoryLabel, eventSlug } from '../lib/site'

type Availability = 'all' | 'available' | 'sold-out'
type SortOrder = 'soonest' | 'latest'

export function EventsPage() {
  const { user } = useAuth()
  const [events, setEvents] = useState<EventItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [availability, setAvailability] = useState<Availability>('all')
  const [sort, setSort] = useState<SortOrder>('soonest')
  const [selected, setSelected] = useState<EventItem | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const handle = window.setTimeout(() => setQuery(name.trim()), 300)
    return () => window.clearTimeout(handle)
  }, [name])

  useEffect(() => {
    let ignore = false
    setLoading(true)
    setError('')
    const loader = query || category
      ? api.searchEvents({ name: query || undefined, category: category || undefined })
      : api.events()
    loader
      .then((rows) => {
        if (!ignore) setEvents(rows)
      })
      .catch((caught) => {
        if (!ignore) setError(caught instanceof ApiError ? caught.message : 'Could not load events')
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [query, category, reloadToken])

  const visible = useMemo(() => {
    const filtered = events.filter((event) => {
      if (availability === 'available') return event.seatsAvailable > 0
      if (availability === 'sold-out') return event.seatsAvailable === 0
      return true
    })
    return filtered.sort((a, b) => {
      const delta = new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
      return sort === 'soonest' ? delta : -delta
    })
  }, [availability, events, sort])

  function bookReason(event: EventItem) {
    if (!user) return 'Log in to book'
    if (hasStarted(event.startsAt)) return 'Already started'
    if (event.seatsAvailable < 1) return 'Sold out'
    return ''
  }

  return (
    <section>
      <PageMeta
        title="Upcoming events | Front Row"
        description="Upcoming concerts, theatre, sports, and conferences, with the price per ticket and the seats still available."
        path="/"
      />
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">Upcoming</p>
          <h1 className="font-display text-4xl">Events</h1>
        </div>
      </div>

      <div className="mb-6 grid gap-3 rounded-2xl border border-line bg-card p-4 md:grid-cols-4">
        <label className="md:col-span-2">
          <span className="mb-1.5 block text-sm font-medium">Search by name</span>
          <input className={inputClass} value={name} placeholder="Event name" onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-medium">Category</span>
          <select className={inputClass} value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((item) => <option key={item} value={item}>{categoryLabel(item)}</option>)}
          </select>
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-medium">Availability</span>
          <select className={inputClass} value={availability} onChange={(event) => setAvailability(event.target.value as Availability)}>
            <option value="all">All</option>
            <option value="available">Seats available</option>
            <option value="sold-out">Sold out</option>
          </select>
        </label>
        <label className="md:col-span-2">
          <span className="mb-1.5 block text-sm font-medium">Sort by date</span>
          <select className={inputClass} value={sort} onChange={(event) => setSort(event.target.value as SortOrder)}>
            <option value="soonest">Soonest first</option>
            <option value="latest">Latest first</option>
          </select>
        </label>
      </div>

      {notice ? <div className="mb-4"><Notice tone="success">{notice}</Notice></div> : null}
      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}
      {loading && events.length === 0 ? <SkeletonGrid /> : null}

      {!loading && !error && visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-card px-6 py-12 text-center">
          <h2 className="font-display text-2xl">No events match</h2>
          <p className="mt-2 text-muted">Try another name or category. Only events that have not started are listed.</p>
        </div>
      ) : null}

      {!loading || events.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((event) => {
            const reason = bookReason(event)
            return (
              <article key={event.id} className="flex flex-col rounded-2xl border border-line bg-card p-5 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-pine">{categoryLabel(event.category)}</p>
                  <p className="text-xs text-muted">{event.eventCode}</p>
                </div>
                <h2 className="mt-3 font-display text-2xl leading-tight">
                  <Link className="hover:underline" to={`/events/${eventSlug(event.eventCode)}`}>{event.name}</Link>
                </h2>
                <p className="mt-2 text-sm text-muted">{categoryLabel(event.category)} at {event.venue}.</p>
                <dl className="mt-4 space-y-1 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-muted">When</dt><dd className="text-right">{formatWhen(event.startsAt)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted">Venue</dt><dd className="text-right">{event.venue}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted">Price</dt><dd>{formatMoney(event.ticketPrice)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted">Seats</dt><dd>{event.seatsAvailable}</dd></div>
                </dl>
                <div className="mt-5">
                  <Button className="w-full" disabled={Boolean(reason)} onClick={() => setSelected(event)}>
                    {reason || 'Book'}
                  </Button>
                </div>
              </article>
            )
          })}
        </div>
      ) : null}

      {selected ? (
        <BookingDialog
          event={selected}
          onClose={() => setSelected(null)}
          onBooked={(message) => {
            setSelected(null)
            setNotice(message)
            setReloadToken((token) => token + 1)
          }}
        />
      ) : null}
    </section>
  )
}
