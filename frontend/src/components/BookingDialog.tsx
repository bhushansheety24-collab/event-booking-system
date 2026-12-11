import { useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import type { EventItem } from '../api/types'
import { formatMoney } from '../lib/format'
import { Button, Modal, Notice } from './ui'

interface BookingOperation {
  key: string
  tickets: number
}

export function BookingDialog({
  event,
  onClose,
  onBooked,
}: {
  event: EventItem
  onClose: () => void
  onBooked: (message: string) => void
}) {
  const [tickets, setTickets] = useState(1)
  const operation = useRef<BookingOperation | null>(null)
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState('')
  const [retryable, setRetryable] = useState(false)
  const [ticketError, setTicketError] = useState('')

  const total = event.ticketPrice * tickets

  function keyFor(quantity: number) {
    if (operation.current && operation.current.tickets === quantity) return operation.current.key
    const next = { key: crypto.randomUUID(), tickets: quantity }
    operation.current = next
    return next.key
  }

  async function submit(retry: boolean) {
    if (inFlight.current) return
    if (!Number.isInteger(tickets) || tickets < 1) {
      setTicketError('Choose a whole number of tickets, at least 1.')
      return
    }
    if (tickets > event.seatsAvailable) {
      setTicketError(`Only ${event.seatsAvailable} seats are left. The server will reject more than that.`)
      return
    }
    setTicketError('')
    inFlight.current = true
    setPending(true)
    setError('')
    const quantity = retry && operation.current ? operation.current.tickets : tickets
    const key = retry && operation.current ? operation.current.key : keyFor(tickets)
    try {
      const result = await api.book(event.id, quantity, key)
      onBooked(result.replayed
        ? `This request was already booked. Booking #${result.booking.id} is unchanged.`
        : `Booked ${result.booking.tickets} ticket${result.booking.tickets === 1 ? '' : 's'} for ${formatMoney(result.booking.totalPrice)}.`)
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 0
      const message = caught instanceof Error ? caught.message : 'Booking failed'
      setError(message)
      setRetryable(status === 0 || status === 503)
      if (status === 409 && /different booking/i.test(message)) {
        operation.current = null
        setRetryable(false)
      }
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    <Modal title={`Book ${event.name}`} onClose={onClose}>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-muted">When</dt>
          <dd>{new Date(event.startsAt).toLocaleString()}</dd>
        </div>
        <div>
          <dt className="text-muted">Venue</dt>
          <dd>{event.venue}</dd>
        </div>
        <div>
          <dt className="text-muted">Price each</dt>
          <dd>{formatMoney(event.ticketPrice)}</dd>
        </div>
        <div>
          <dt className="text-muted">Seats left</dt>
          <dd>{event.seatsAvailable}</dd>
        </div>
      </dl>

      <div className="mt-5">
        <label className="mb-1.5 block text-sm font-medium" htmlFor="ticket-count">Tickets</label>
        <input
          id="ticket-count"
          className="w-28 rounded-lg border border-line bg-card px-3 py-2.5"
          type="number"
          min={1}
          max={event.seatsAvailable}
          step={1}
          value={tickets}
          onChange={(event) => {
            setTickets(Number(event.target.value))
            setTicketError('')
          }}
        />
        {ticketError ? <p className="mt-1 text-sm text-clay" role="alert">{ticketError}</p> : null}
      </div>

      <p className="mt-4 font-display text-3xl">{formatMoney(Number.isFinite(total) ? total : 0)}</p>
      <p className="text-sm text-muted">Total is calculated here for review. The server stores the price at the moment the booking is accepted.</p>

      {error ? <div className="mt-4"><Notice tone="error">{error}</Notice></div> : null}

      <div className="mt-5 flex flex-wrap gap-2">
        <Button disabled={pending} onClick={() => void submit(false)}>{pending ? 'Booking…' : 'Confirm booking'}</Button>
        {retryable ? (
          <Button variant="secondary" disabled={pending} onClick={() => void submit(true)}>Retry same request</Button>
        ) : null}
      </div>
    </Modal>
  )
}
