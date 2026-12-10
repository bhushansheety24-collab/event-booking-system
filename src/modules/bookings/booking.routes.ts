import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../../clock';
import { HttpError } from '../../errors';
import { catchErrors, type AuthenticatedRequest } from '../../http';
import { requireAuth } from '../../middleware/auth';
import { cancelBooking, listMyBookings, type LockMode } from './booking.service';

export function bookingRouter(db: DatabaseSync, clock: Clock, jwtSecret: string): Router {
  const router = Router();
  router.use(requireAuth(jwtSecret));

  router.get('/me', catchErrors((req, res) => {
    const user = (req as AuthenticatedRequest).user;
    res.json({ bookings: listMyBookings(db, user.id) });
  }));

  router.post('/:id/cancel', catchErrors((req, res) => {
    const user = (req as AuthenticatedRequest).user;
    const booking = cancelBooking(db, clock, {
      userId: user.id,
      bookingId: routeId(req.params.id),
      lock: readLock(req.query.lock),
    });
    res.json({ booking });
  }));

  return router;
}

function routeId(value: string | string[]): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!/^[1-9]\d*$/.test(raw ?? '')) {
    throw new HttpError(400, 'Booking id must be a positive whole number');
  }
  return Number(raw);
}

function readLock(value: unknown): LockMode {
  if (value === undefined) return 'pessimistic';
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === 'optimistic' || raw === 'pessimistic') return raw;
  throw new HttpError(400, "lock must be either 'optimistic' or 'pessimistic'");
}
