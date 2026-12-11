import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, api } from '../api/client'
import { CATEGORIES, type Booking, type EventInput, type EventItem } from '../api/types'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { breadcrumbSchema, PageMeta } from '../components/PageMeta'
import { Button, Field, Modal, Notice, inputClass } from '../components/ui'
import { categoryLabel } from '../lib/site'
import { formatMoney, formatWhen, fromDateTimeLocal, toDateTimeLocal } from '../lib/format'

const emptyForm = {
  eventCode: '',
  name: '',
  venue: '',
  category: 'concert',
  startsAt: '',
  ticketPrice: '',
  seatsAvailable: '',
}

export function AdminPage() {
  const [events, setEvents] = useState<EventItem[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState<EventItem | null>(null)
  const [seatsFor, setSeatsFor] = useState<EventItem | null>(null)
  const [extraSeats, setExtraSeats] = useState('10')
  const [deleteTarget, setDeleteTarget] = useState<EventItem | null>(null)
  const [pending, setPending] = useState(false)

  function load() {
    setLoading(true)
    setError('')
    Promise.all([
      api.searchEvents({ from: '1970-01-01' }),
      api.myBookings(),
    ])
      .then(([nextEvents, nextBookings]) => {
        setEvents(nextEvents)
        setBookings(nextBookings)
      })
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : 'Could not load the admin desk'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [])

  function setField(key: keyof typeof emptyForm, value: string) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function validate(includeSeats: boolean) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(form.eventCode.trim())) return 'Event code must be 1-40 letters, numbers, hyphens, or underscores.'
    if (!form.name.trim() || !form.venue.trim()) return 'Name and venue are required.'
    if (!form.startsAt) return 'Choose a date and time.'
    const price = Number(form.ticketPrice)
    if (!Number.isFinite(price) || price < 0) return 'Ticket price must be a non-negative amount.'
    if (includeSeats) {
      const seats = Number(form.seatsAvailable)
      if (!Number.isInteger(seats) || seats < 0) return 'Seats must be a whole number of at least 0.'
    }
    return ''
  }

  async function onCreate(event: FormEvent) {
    event.preventDefault()
    const problem = validate(true)
    if (problem) {
      setError(problem)
      return
    }
    setPending(true)
    setError('')
    const input: EventInput = {
      eventCode: form.eventCode.trim(),
      name: form.name.trim(),
      venue: form.venue.trim(),
      category: form.category,
      startsAt: fromDateTimeLocal(form.startsAt),
      ticketPrice: Number(form.ticketPrice),
      seatsAvailable: Number(form.seatsAvailable),
    }
    try {
      await api.createEvent(input)
      setForm(emptyForm)
      setNotice(`${input.name} is on the calendar.`)
      load()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not create the event')
    } finally {
      setPending(false)
    }
  }

  async function onEdit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    const problem = validate(false)
    if (problem) {
      setError(problem)
      return
    }
    setPending(true)
    setError('')
    try {
      await api.updateEvent(editing.id, {
        eventCode: form.eventCode.trim(),
        name: form.name.trim(),
        venue: form.venue.trim(),
        category: form.category,
        startsAt: fromDateTimeLocal(form.startsAt),
        ticketPrice: Number(form.ticketPrice),
        version: editing.version,
      })
      setEditing(null)
      setNotice('Event updated.')
      load()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not update the event')
    } finally {
      setPending(false)
    }
  }

  function beginEdit(event: EventItem) {
    setEditing(event)
    setForm({
      eventCode: event.eventCode,
      name: event.name,
      venue: event.venue,
      category: event.category,
      startsAt: toDateTimeLocal(event.startsAt),
      ticketPrice: String(event.ticketPrice),
      seatsAvailable: String(event.seatsAvailable),
    })
  }

  async function addSeats() {
    if (!seatsFor) return
    const seats = Number(extraSeats)
    if (!Number.isInteger(seats) || seats < 1) {
      setError('Seats to add must be a whole number of at least 1.')
      return
    }
    setPending(true)
    setError('')
    try {
      const updated = await api.addSeats(seatsFor.id, seats)
      setNotice(`${updated.name} now has ${updated.seatsAvailable} seats available.`)
      setSeatsFor(null)
      load()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not add seats')
    } finally {
      setPending(false)
    }
  }

  async function remove(event: EventItem) {
    setPending(true)
    setError('')
    try {
      await api.deleteEvent(event.id)
      setNotice(`${event.name} was deleted.`)
      setDeleteTarget(null)
      load()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not delete the event')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="space-y-8">
      <PageMeta
        title="Manage events | Front Row"
        description="Administrators add events, change details, add seats, and delete events that have no bookings."
        path="/admin"
        index={false}
        jsonLd={breadcrumbSchema([
          { name: 'Front Row', path: '/' },
          { name: 'Manage events', path: '/admin' },
        ])}
      />
      <Breadcrumbs items={[{ label: 'Front Row', to: '/' }, { label: 'Manage events' }]} />
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-pine">Desk</p>
        <h1 className="font-display text-4xl">Manage events</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Seat totals live on the server. This screen shows the seats still available. The API does not return the full seat capacity figure, and it does not list every customer’s bookings — only the ones on this admin account.
        </p>
      </div>
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      <form className="grid gap-4 rounded-2xl border border-line bg-card p-5 md:grid-cols-2" onSubmit={editing ? onEdit : onCreate}>
        <h2 className="font-display text-2xl md:col-span-2">{editing ? `Edit ${editing.name}` : 'Add an event'}</h2>
        <Field label="Event code"><input className={inputClass} value={form.eventCode} onChange={(event) => setField('eventCode', event.target.value)} /></Field>
        <Field label="Name"><input className={inputClass} value={form.name} onChange={(event) => setField('name', event.target.value)} /></Field>
        <Field label="Venue"><input className={inputClass} value={form.venue} onChange={(event) => setField('venue', event.target.value)} /></Field>
        <Field label="Category">
          <select className={inputClass} value={form.category} onChange={(event) => setField('category', event.target.value)}>
            {CATEGORIES.map((item) => <option key={item} value={item}>{categoryLabel(item)}</option>)}
          </select>
        </Field>
        <Field label="Date and time"><input className={inputClass} type="datetime-local" value={form.startsAt} onChange={(event) => setField('startsAt', event.target.value)} /></Field>
        <Field label="Ticket price"><input className={inputClass} type="number" min="0" step="0.01" value={form.ticketPrice} onChange={(event) => setField('ticketPrice', event.target.value)} /></Field>
        {editing ? null : (
          <Field label="Seats available"><input className={inputClass} type="number" min="0" step="1" value={form.seatsAvailable} onChange={(event) => setField('seatsAvailable', event.target.value)} /></Field>
        )}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button type="submit" disabled={pending || loading}>{editing ? 'Save changes' : 'Add event'}</Button>
          {editing ? <Button variant="secondary" onClick={() => { setEditing(null); setForm(emptyForm) }}>Cancel edit</Button> : null}
        </div>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-line bg-card">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-line text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Event</th>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Seats available</th>
              <th className="px-4 py-3 font-medium">Price</th>
              <th className="px-4 py-3 font-medium"> </th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id} className="border-b border-line last:border-0">
                <td className="px-4 py-3">
                  <p className="font-medium">{event.name}</p>
                  <p className="text-muted">{event.eventCode} · {categoryLabel(event.category)} · {event.venue}</p>
                </td>
                <td className="px-4 py-3">{formatWhen(event.startsAt)}</td>
                <td className="px-4 py-3">{event.seatsAvailable}</td>
                <td className="px-4 py-3">{formatMoney(event.ticketPrice)}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="secondary" onClick={() => beginEdit(event)}>Edit</Button>
                    <Button variant="secondary" onClick={() => { setSeatsFor(event); setExtraSeats('10') }}>Add seats</Button>
                    <Button variant="danger" onClick={() => setDeleteTarget(event)}>Delete</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && events.length === 0 ? <p className="px-4 py-8 text-center text-muted">No events yet.</p> : null}
      </div>

      <div>
        <h2 className="font-display text-2xl">Bookings on this account</h2>
        {bookings.length === 0 ? <p className="mt-2 text-muted">This admin has no personal bookings.</p> : (
          <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-card">
            {bookings.map((booking) => (
              <li key={booking.id} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
                <span>#{booking.id} · {booking.event.name}</span>
                <span className="capitalize">{booking.status} · {booking.tickets} tickets · {formatMoney(booking.totalPrice)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {seatsFor ? (
        <Modal title={`Add seats to ${seatsFor.name}`} onClose={() => setSeatsFor(null)}>
          <p className="text-sm text-muted">{seatsFor.seatsAvailable} seats are available now. Added seats increase that number. They do not replace it.</p>
          <div className="mt-4">
            <Field label="Seats to add">
              <input className={inputClass} type="number" min="1" step="1" value={extraSeats} onChange={(event) => setExtraSeats(event.target.value)} />
            </Field>
          </div>
          <div className="mt-5">
            <Button disabled={pending} onClick={() => void addSeats()}>Add seats</Button>
          </div>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <Modal title="Delete this event?" onClose={() => setDeleteTarget(null)}>
          <p>{deleteTarget.name} will be removed. The server rejects the delete if anyone has booked it.</p>
          {error ? <div className="mt-4"><Notice tone="error">{error}</Notice></div> : null}
          <div className="mt-5 flex gap-2">
            <Button variant="danger" disabled={pending} onClick={() => void remove(deleteTarget)}>Delete event</Button>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>Keep it</Button>
          </div>
        </Modal>
      ) : null}
    </section>
  )
}
