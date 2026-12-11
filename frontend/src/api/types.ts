export type Role = 'user' | 'admin'

export interface User {
  id: number
  email: string
  name: string
  role: Role
}

export interface EventItem {
  id: number
  eventCode: string
  name: string
  venue: string
  category: string
  startsAt: string
  ticketPrice: number
  seatsAvailable: number
  version: number
  createdAt: string
  updatedAt: string
}

export interface Booking {
  id: number
  userId: number
  eventId: number
  tickets: number
  unitPrice: number
  totalPrice: number
  bookedAt: string
  status: 'confirmed' | 'cancelled'
  cancelledAt: string | null
  event: {
    eventCode: string
    name: string
    venue: string
    startsAt: string
    seatsAvailable: number
  }
}

export interface EventInput {
  eventCode: string
  name: string
  venue: string
  category: string
  startsAt: string
  ticketPrice: number
  seatsAvailable: number
}

export const CATEGORIES = ['concert', 'conference', 'sports', 'theatre'] as const
