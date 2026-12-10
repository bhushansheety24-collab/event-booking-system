import type { NextFunction, Request, Response } from 'express';
import { verifyToken } from '../auth/token';
import { HttpError } from '../errors';
import type { AuthenticatedRequest } from '../http';

export function requireAuth(secret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) {
      next(new HttpError(401, 'Authentication required'));
      return;
    }
    try {
      (req as AuthenticatedRequest).user = verifyToken(header.slice('Bearer '.length).trim(), secret);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if ((req as AuthenticatedRequest).user?.role !== 'admin') {
    next(new HttpError(403, 'Only admins can perform this action'));
    return;
  }
  next();
}
