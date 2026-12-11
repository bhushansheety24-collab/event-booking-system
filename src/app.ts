import express, { type Express } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { systemClock, type Clock } from './clock';
import { migrate } from './db/migrate';
import { errorHandler } from './http';
import { authRouter } from './modules/auth/auth.routes';
import { bookingRouter } from './modules/bookings/booking.routes';
import { eventRouter } from './modules/events/event.routes';

export interface AppOptions {
  db: DatabaseSync;
  jwtSecret: string;
  clock?: Clock;
}

export function createApp(options: AppOptions): Express {
  migrate(options.db);
  const clock = options.clock ?? systemClock();
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter(options.db, clock, options.jwtSecret));
  app.use('/api/events', eventRouter(options.db, clock, options.jwtSecret));
  app.use('/api/bookings', bookingRouter(options.db, clock, options.jwtSecret));
  app.use(errorHandler);
  return app;
}
