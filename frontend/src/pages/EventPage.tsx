import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import type { EventItem } from '../api/types'
import { useAuth } from '../auth/AuthProvider'
import { BookingDialog } from '../components/BookingDialog'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { breadcrumbSchema, PageMeta } from '../components/PageMeta'
import { Button, Notice, SkeletonGrid } from '../components/ui'
import { formatMoney, formatWhen, hasStarted } from '../lib/format'
import { absoluteUrl, categoryLabel, eventSlug } from '../lib/site'

export function EventPage() {
  const { code = '' } = useParams()
  const { user } = useAuth()
  const [event, setEvent] = useState<EventItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [booking, setBooking] = useState(false)

  useEffect(() => {
    let ignore = false
    setLoading(true)
    setError('')
    api.searchEvents({ from: '1970-01-01' })
      .then((rows) => {
        if (ignore) return
        const match = rows.find((item) => eventSlug(item.eventCode) === eventSlug(code)) ?? null
        setEvent(match)
        if (!match) setError('')
      })
      .catch((caught) => {
        if (!ignore) setError(caught instanceof ApiError ? caught.message : 'Could not load this event')
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [code])

  const path = `/events/${eventSlug(code)}`
  const crumbs = [
    { name: 'Front Row', path: '/' },
    { name: event?.name ?? 'Event', path },
  ]

  if (loading) {
    return (
      <section>
        <h1 className="font-display text-4xl">Loading event</h1>
        <div className="mt-6"><SkeletonGrid /></div>
      </section>
    )
  }

  if (error || !event) {
    return (
      <section className="max-w-xl">
        <PageMeta
          title="Event not found | Front Row"
          description="This event code is not on the upcoming list."
          path={path}
          index={false}
        />
        <Breadcrumbs items={[{ label: 'Front Row', to: '/' }, { label: 'Event not found' }]} />
        <h1 className="font-display text-4xl">Event not found</h1>
        <p className="mt-3 text-muted">{error || 'That code is not on the upcoming list. It may have started already, or the code may be wrong.'}</p>
        <Link className="mt-6 inline-block font-semibold text-pine hover:underline" to="/">Back to events</Link>
      </section>
    )
  }

  const reason = !user ? 'Log in to book' : hasStarted(event.startsAt) ? 'Already started' : event.seatsAvailable < 1 ? 'Sold out' : ''
  const description = `${categoryLabel(event.category)} at ${event.venue} on ${formatWhen(event.startsAt)}. ${formatMoney(event.ticketPrice)} per ticket, ${event.seatsAvailable} seats left.`

  return (
    <section className="max-w-3xl">
      <PageMeta
        title={`${event.name} | Front Row`}
        description={description}
        path={path}
        index={false}
        jsonLd={[
          breadcrumbSchema(crumbs),
          {
            '@type': 'Event',
            name: event.name,
            startDate: event.startsAt,
            eventStatus: 'https://schema.org/EventScheduled',
            eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
            location: { '@type': 'Place', name: event.venue },
            organizer: { '@type': 'Organization', name: 'Front Row', url: absoluteUrl('/') },
            offers: {
              '@type': 'Offer',
              price: event.ticketPrice,
              priceCurrency: 'INR',
              availability: event.seatsAvailable > 0 ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
              url: absoluteUrl(path),
            },
          },
        ]}
      />
      <Breadcrumbs items={[{ label: 'Front Row', to: '/' }, { label: event.name }]} />
      {notice ? <div className="mb-4"><Notice tone="success">{notice}</Notice></div> : null}
      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">{categoryLabel(event.category)}</p>
      <h1 className="mt-2 font-display text-4xl sm:text-5xl">{event.name}</h1>
      <p className="mt-3 text-muted">{categoryLabel(event.category)} at {event.venue}. Event code {event.eventCode}.</p>
      <dl className="mt-6 grid gap-4 rounded-2xl border border-line bg-card p-5 sm:grid-cols-2">
        <div><dt className="text-sm text-muted">When</dt><dd className="mt-1 font-medium">{formatWhen(event.startsAt)}</dd></div>
        <div><dt className="text-sm text-muted">Venue</dt><dd className="mt-1 font-medium">{event.venue}</dd></div>
        <div><dt className="text-sm text-muted">Price</dt><dd className="mt-1 font-medium">{formatMoney(event.ticketPrice)}</dd></div>
        <div><dt className="text-sm text-muted">Seats left</dt><dd className="mt-1 font-medium">{event.seatsAvailable}</dd></div>
      </dl>
      <div className="mt-6">
        <Button disabled={Boolean(reason)} onClick={() => setBooking(true)}>{reason || 'Book'}</Button>
      </div>
      {booking ? (
        <BookingDialog
          event={event}
          onClose={() => setBooking(false)}
          onBooked={(message) => {
            setBooking(false)
            setNotice(message)
            api.searchEvents({ from: '1970-01-01' }).then((rows) => {
              const match = rows.find((item) => item.id === event.id)
              if (match) setEvent(match)
            }).catch(() => {})
          }}
        />
      ) : null}
    </section>
  )
}
