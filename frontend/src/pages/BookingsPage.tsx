import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import type { Booking } from '../api/types'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { breadcrumbSchema, PageMeta } from '../components/PageMeta'
import { Button, Modal, Notice, SkeletonGrid } from '../components/ui'
import { formatMoney, formatWhen, hasStarted } from '../lib/format'
import { eventSlug } from '../lib/site'

export function BookingsPage() {
  const [bookings, setBookings] = useState<Booking[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingId, setPendingId] = useState<number | null>(null)
  const [confirming, setConfirming] = useState<Booking | null>(null)

  function load() {
    setLoading(true)
    setError('')
    api.myBookings()
      .then(setBookings)
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : 'Could not load bookings'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [])

  async function cancel(booking: Booking) {
    setPendingId(booking.id)
    setError('')
    try {
      await api.cancelBooking(booking.id)
      setNotice(`Booking #${booking.id} is cancelled and the seats are available again.`)
      setConfirming(null)
      load()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not cancel')
    } finally {
      setPendingId(null)
    }
  }

  return (
    <section>
      <PageMeta
        title="My bookings | Front Row"
        description="Tickets you have booked with Front Row, including the event, the total paid, and whether the booking is still confirmed."
        path="/bookings"
        index={false}
        jsonLd={breadcrumbSchema([
          { name: 'Front Row', path: '/' },
          { name: 'My bookings', path: '/bookings' },
        ])}
      />
      <Breadcrumbs items={[{ label: 'Front Row', to: '/' }, { label: 'My bookings' }]} />
      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">Tickets</p>
      <h1 className="font-display text-4xl">My bookings</h1>
      {notice ? <div className="mt-4"><Notice tone="success">{notice}</Notice></div> : null}
      {error ? <div className="mt-4"><Notice tone="error">{error}</Notice></div> : null}
      {loading ? <div className="mt-6"><SkeletonGrid /></div> : null}
      {!loading && bookings.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-line bg-card px-6 py-12 text-center">
          <h2 className="font-display text-2xl">No bookings yet</h2>
          <p className="mt-2 text-muted">When you book an event, it will show up here.</p>
        </div>
      ) : null}
      {!loading ? (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-card">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Booking</th>
                <th className="px-4 py-3 font-medium">Event</th>
                <th className="px-4 py-3 font-medium">Booked</th>
                <th className="px-4 py-3 font-medium">Tickets</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium"> </th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((booking) => {
                const canCancel = booking.status === 'confirmed' && !hasStarted(booking.event.startsAt)
                return (
                  <tr key={booking.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3 font-medium">#{booking.id}</td>
                    <td className="px-4 py-3">
                      <Link className="font-medium text-pine hover:underline" to={`/events/${eventSlug(booking.event.eventCode)}`}>
                        {booking.event.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{formatWhen(booking.bookedAt)}</td>
                    <td className="px-4 py-3">{booking.tickets}</td>
                    <td className="px-4 py-3">{formatMoney(booking.totalPrice)}</td>
                    <td className="px-4 py-3 capitalize">{booking.status}</td>
                    <td className="px-4 py-3 text-right">
                      {canCancel ? (
                        <Button variant="secondary" onClick={() => setConfirming(booking)}>Cancel</Button>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {confirming ? (
        <Modal title="Cancel this booking?" onClose={() => setConfirming(null)}>
          <p>Booking #{confirming.id} for {confirming.event.name} will be marked cancelled, and {confirming.tickets} seat{confirming.tickets === 1 ? '' : 's'} will go back on sale.</p>
          <div className="mt-5 flex gap-2">
            <Button variant="danger" disabled={pendingId === confirming.id} onClick={() => void cancel(confirming)}>
              {pendingId === confirming.id ? 'Cancelling…' : 'Cancel booking'}
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(null)}>Keep it</Button>
          </div>
        </Modal>
      ) : null}
    </section>
  )
}
