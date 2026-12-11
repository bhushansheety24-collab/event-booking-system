import type { Booking, EventInput, EventItem, User } from './types'

const TOKEN_KEY = 'frontrow.token'
const USER_KEY = 'frontrow.user'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

let onUnauthorized = () => {}

export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler
}

export function loadSession(): { token: string; user: User } | null {
  const token = localStorage.getItem(TOKEN_KEY)
  const raw = localStorage.getItem(USER_KEY)
  if (!token || !raw) return null
  try {
    return { token, user: JSON.parse(raw) as User }
  } catch {
    return null
  }
}

export function saveSession(token: string, user: User) {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
}

interface RequestOptions {
  method?: string
  body?: unknown
  idempotencyKey?: string
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<{ data: T; status: number }> {
  const headers = new Headers()
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey)

  let response: Response
  try {
    response = await fetch(path, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError(0, 'Network error. Check your connection and try again.')
  }

  if (response.status === 401) onUnauthorized()
  if (response.status === 204) return { data: undefined as T, status: 204 }

  const payload = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) {
    throw new ApiError(response.status, payload.error ?? 'The request could not be completed.')
  }
  return { data: payload as T, status: response.status }
}

export const api = {
  async register(input: { name: string; email: string; password: string }) {
    const { data } = await request<{ user: User }>('/api/auth/register', { body: input })
    return data.user
  },

  async login(input: { email: string; password: string }) {
    const { data } = await request<{ token: string; user: User }>('/api/auth/login', { body: input })
    saveSession(data.token, data.user)
    return data
  },

  async events() {
    const { data } = await request<{ events: EventItem[] }>('/api/events')
    return data.events
  },

  async searchEvents(query: { name?: string; category?: string; from?: string }) {
    const params = new URLSearchParams()
    if (query.name) params.set('name', query.name)
    if (query.category) params.set('category', query.category)
    if (query.from) params.set('from', query.from)
    const { data } = await request<{ events: EventItem[] }>(`/api/events/search?${params.toString()}`)
    return data.events
  },

  async createEvent(input: EventInput) {
    const { data } = await request<{ event: EventItem }>('/api/events', { body: input })
    return data.event
  },

  async updateEvent(id: number, input: Partial<EventInput> & { version: number }) {
    const { data } = await request<{ event: EventItem }>(`/api/events/${id}`, { method: 'PUT', body: input })
    return data.event
  },

  async deleteEvent(id: number) {
    await request<void>(`/api/events/${id}`, { method: 'DELETE' })
  },

  async addSeats(id: number, seats: number) {
    const { data } = await request<{ event: EventItem }>(`/api/events/${id}/add-seats`, { body: { seats } })
    return data.event
  },

  async book(eventId: number, tickets: number, idempotencyKey: string) {
    const { data, status } = await request<{ booking: Booking }>(`/api/events/${eventId}/book`, {
      body: { tickets },
      idempotencyKey,
    })
    return { booking: data.booking, replayed: status === 200 }
  },

  async myBookings() {
    const { data } = await request<{ bookings: Booking[] }>('/api/bookings/me')
    return data.bookings
  },

  async cancelBooking(id: number) {
    const { data } = await request<{ booking: Booking }>(`/api/bookings/${id}/cancel`, { method: 'POST' })
    return data.booking
  },
}
