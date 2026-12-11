import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Clock } from '../../clock';
import { HttpError } from '../../errors';
import { catchErrors, parseBody, type AuthenticatedRequest } from '../../http';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import { readLockMode } from '../bookings/lock-mode';
import { addSeats, bookTickets } from '../bookings/booking.service';
import { createEvent, deleteEvent, listUpcomingEvents, searchEvents, updateEvent } from './event.service';

const eventCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, 'Event code must be 1-40 letters, numbers, hyphens, or underscores');

const createSchema = z.object({
  eventCode,
  name: z.string().trim().min(1, 'Name is required').max(120, 'Name must be at most 120 characters'),
  venue: z.string().trim().min(1, 'Venue is required').max(160, 'Venue must be at most 160 characters'),
  category: z.string().trim().min(1, 'Category is required'),
  startsAt: z.string().min(1, 'Event date and time is required'),
  ticketPrice: z.number({ error: 'Ticket price must be a non-negative amount' }),
  seatsAvailable: z.number({ error: 'Seats available must be a whole number of at least 0' }),
});

const updateSchema = z
  .object({
    eventCode: eventCode.optional(),
    name: z.string().trim().min(1, 'Name is required').max(120, 'Name must be at most 120 characters').optional(),
    venue: z.string().trim().min(1, 'Venue is required').max(160, 'Venue must be at most 160 characters').optional(),
    category: z.string().trim().min(1, 'Category is required').optional(),
    startsAt: z.string().min(1, 'Event date and time is required').optional(),
    ticketPrice: z.number({ error: 'Ticket price must be a non-negative amount' }).optional(),
    version: z.number().int('Version must be a whole number').optional(),
  })
  .refine((value) => Object.entries(value).some(([key, entry]) => key !== 'version' && entry !== undefined), {
    message: 'Provide at least one event field to update',
  });

const bookSchema = z.object({
  tickets: z
    .number({ error: 'Tickets must be a whole number of at least 1' })
    .int('Tickets must be a whole number of at least 1')
    .min(1, 'Tickets must be a whole number of at least 1'),
});

const seatsSchema = z.object({
  seats: z
    .number({ error: 'Seats must be a whole number of at least 1' })
    .int('Seats must be a whole number of at least 1')
    .min(1, 'Seats must be a whole number of at least 1'),
});

export function eventRouter(db: DatabaseSync, clock: Clock, jwtSecret: string): Router {
  const router = Router();
  router.use(requireAuth(jwtSecret));

  router.get('/', catchErrors((_req, res) => {
    res.json({ events: listUpcomingEvents(db, clock) });
  }));

  router.get('/search', catchErrors((req, res) => {
    const query = req.query;
    res.json({
      events: searchEvents(db, clock, {
        name: optionalText(query.name, 'name'),
        venue: optionalText(query.venue, 'venue'),
        category: optionalText(query.category, 'category'),
        from: optionalText(query.from, 'from'),
        to: optionalText(query.to, 'to'),
        minPrice: optionalNumber(query.minPrice, 'minPrice'),
        maxPrice: optionalNumber(query.maxPrice, 'maxPrice'),
      }),
    });
  }));

  router.post('/', requireAdmin, catchErrors((req, res) => {
    const body = parseBody(createSchema, req.body);
    const event = createEvent(db, clock, body);
    res.status(201).json({ event });
  }));

  router.put('/:id', requireAdmin, catchErrors((req, res) => {
    const body = parseBody(updateSchema, req.body);
    const event = updateEvent(db, clock, routeId(req.params.id), body);
    res.json({ event });
  }));

  router.delete('/:id', requireAdmin, catchErrors((req, res) => {
    deleteEvent(db, routeId(req.params.id));
    res.status(204).send();
  }));

  router.post('/:id/book', catchErrors((req, res) => {
    const body = parseBody(bookSchema, req.body);
    const result = bookTickets(db, clock, {
      userId: (req as AuthenticatedRequest).user.id,
      eventId: routeId(req.params.id),
      tickets: body.tickets,
      lock: readLockMode(req.query.lock),
      idempotencyKey: readIdempotencyKey(req.header('idempotency-key')),
    });
    res.status(result.replayed ? 200 : 201).json({ booking: result.booking });
  }));

  router.post('/:id/add-seats', requireAdmin, catchErrors((req, res) => {
    const body = parseBody(seatsSchema, req.body);
    const event = addSeats(db, clock, {
      eventId: routeId(req.params.id),
      seats: body.seats,
      lock: readLockMode(req.query.lock),
    });
    res.json({ event });
  }));

  return router;
}

function routeId(value: string | string[]): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!/^[1-9]\d*$/.test(raw ?? '')) {
    throw new HttpError(400, 'Event id must be a positive whole number');
  }
  return Number(raw);
}

function readIdempotencyKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const key = value.trim();
  if (key.length < 1 || key.length > 255) {
    throw new HttpError(400, 'Idempotency-Key must be between 1 and 255 characters');
  }
  return key;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `${field} must be text`);
  }
  return value;
}

function optionalNumber(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' || raw.trim() === '' || Number.isNaN(Number(raw))) {
    throw new HttpError(400, `${field} must be a number`);
  }
  return Number(raw);
}
