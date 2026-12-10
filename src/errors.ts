export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

interface SqliteException extends Error {
  code?: string;
  errcode?: number;
}

function asSqlite(error: unknown): SqliteException | null {
  if (typeof error !== 'object' || error === null) return null;
  const candidate = error as SqliteException;
  if (candidate.code !== 'ERR_SQLITE_ERROR') return null;
  return candidate;
}

/** SQLITE_CONSTRAINT_UNIQUE */
export function isUniqueViolation(error: unknown): boolean {
  const sqlite = asSqlite(error);
  return sqlite?.errcode === 2067 || (sqlite?.message.includes('UNIQUE constraint failed') ?? false);
}

/** SQLITE_BUSY or SQLITE_LOCKED. The other writer still holds the database. */
export function isBusy(error: unknown): boolean {
  const sqlite = asSqlite(error);
  return sqlite?.errcode === 5 || sqlite?.errcode === 6;
}

export class VersionConflict extends Error {
  constructor() {
    super('The event version changed before the write was applied');
    this.name = 'VersionConflict';
  }
}
