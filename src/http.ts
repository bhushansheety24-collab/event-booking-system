import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodType } from 'zod';
import { HttpError } from './errors';

export function catchErrors(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    try {
      const result = handler(req, res, next) as unknown;
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (error) {
      next(error);
    }
  };
}

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new HttpError(400, zodMessage(result.error));
  }
  return result.data;
}

function zodMessage(error: ZodError): string {
  return error.issues.map((issue) => issue.message).join(' ');
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof HttpError) {
    if (error.status === 503) res.setHeader('Retry-After', '1');
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof SyntaxError) {
    res.status(400).json({ error: 'Request body must be valid JSON' });
    return;
  }
  const bodyStatus = bodyParserClientStatus(error);
  if (bodyStatus !== undefined) {
    res.status(bodyStatus).json({ error: BODY_ERROR_MESSAGES[bodyStatus] ?? 'The request body could not be read' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'Internal server error' });
}

const BODY_ERROR_MESSAGES: Record<number, string> = {
  413: 'Request body is too large',
  415: 'Request body encoding or charset is not supported',
};

/**
 * express.json() reports oversized or unreadable bodies as errors that carry a
 * 4xx `status` and a string `type` (for example 'entity.too.large').
 * Those are client errors, so they must not become a 500.
 */
function bodyParserClientStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as { status?: unknown; type?: unknown };
  if (typeof candidate.type !== 'string' || typeof candidate.status !== 'number') return undefined;
  if (candidate.status < 400 || candidate.status > 499) return undefined;
  return candidate.status;
}

export interface AuthUser {
  id: number;
  email: string;
  role: 'user' | 'admin';
}

export interface AuthenticatedRequest extends Request {
  user: AuthUser;
}
