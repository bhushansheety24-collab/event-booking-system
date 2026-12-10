import { HttpError } from '../../errors';

export type LockMode = 'optimistic' | 'pessimistic';

/** Query parameter shared by book, cancel, and add-seats. Omitted means pessimistic. */
export function readLockMode(value: unknown): LockMode {
  if (value === undefined) return 'pessimistic';
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === 'optimistic' || raw === 'pessimistic') return raw;
  throw new HttpError(400, "lock must be either 'optimistic' or 'pessimistic'");
}
