import { HttpError } from './errors';

/** Converts a currency amount to integer cents, rejecting extra fractional digits. */
export function toCents(amount: number, field: string): number {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
    throw new HttpError(400, `${field} must be a non-negative amount`);
  }
  const cents = Math.round(amount * 100);
  if (Math.abs(amount * 100 - cents) > 0.001) {
    throw new HttpError(400, `${field} must have at most 2 decimal places`);
  }
  if (cents > 100_000_000) {
    throw new HttpError(400, `${field} is too large`);
  }
  return cents;
}

export function fromCents(cents: number): number {
  return Number((cents / 100).toFixed(2));
}
