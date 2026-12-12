import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { signToken } from '../../auth/token';
import type { Clock } from '../../clock';
import { catchErrors, parseBody } from '../../http';
import { authenticate, registerUser } from './auth.service';

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters'),
  email: z.string().trim().email('A valid email is required'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password must be at most 72 characters')
    // bcrypt only reads the first 72 bytes. Longer multibyte passwords would be truncated silently.
    .refine((value) => value.length > 72 || Buffer.byteLength(value, 'utf8') <= 72, {
      message: 'Password must be at most 72 bytes. Some characters use more than one byte.',
    }),
});

const loginSchema = z.object({
  email: z.string().trim().email('A valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export function authRouter(db: DatabaseSync, clock: Clock, jwtSecret: string): Router {
  const router = Router();

  router.post('/register', catchErrors((req, res) => {
    const body = parseBody(registerSchema, req.body);
    const user = registerUser(db, clock, body);
    res.status(201).json({ user });
  }));

  router.post('/login', catchErrors((req, res) => {
    const body = parseBody(loginSchema, req.body);
    const user = authenticate(db, body);
    const token = signToken(user, jwtSecret);
    res.status(200).json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  }));

  return router;
}
