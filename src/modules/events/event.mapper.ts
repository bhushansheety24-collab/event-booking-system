import { fromCents } from '../../money';

export interface EventRow {
  id: number;
  event_code: string;
  name: string;
  venue: string;
  category: string;
  starts_at: string;
  ticket_price_cents: number;
  seats_available: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface EventDto {
  id: number;
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  startsAt: string;
  ticketPrice: number;
  seatsAvailable: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export const EVENT_SELECT = `
  SELECT
    e.id,
    e.event_code,
    e.name,
    e.venue,
    c.name AS category,
    e.starts_at,
    e.ticket_price_cents,
    e.seats_available,
    e.version,
    e.created_at,
    e.updated_at
  FROM events e
  JOIN categories c ON c.id = e.category_id
`;

export function toEventDto(row: EventRow): EventDto {
  return {
    id: row.id,
    eventCode: row.event_code,
    name: row.name,
    venue: row.venue,
    category: row.category,
    startsAt: row.starts_at,
    ticketPrice: fromCents(row.ticket_price_cents),
    seatsAvailable: row.seats_available,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
