/**
 * A request the domain refuses: sent as `status` with `{ error: code, ...details }`.
 * Services throw it; the app's error handler turns it into the response.
 */
export class DomainError extends Error {
  override name = 'DomainError';
  constructor(
    /** 502: a service the request needs (Google, Wikipedia) failed; 503: one isn't set up. */
    readonly status: 400 | 403 | 404 | 409 | 502 | 503,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const notFound = () => new DomainError(404, 'not_found');

/** Whether `err` is Postgres refusing a row because of the unique index or constraint `name`. */
export function isUniqueViolation(err: unknown, name: string): boolean {
  const e = err as { code?: string; constraint?: string } | null;
  return e?.code === '23505' && e.constraint === name;
}
