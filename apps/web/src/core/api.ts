// Calls to the Samwise API (same origin: Vite proxies /api in development, the reverse
// proxy in production). The session cookie goes along by itself.

/** The API refused a request: `code` is its error code (e.g. "bed_not_empty"). */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(`API ${status}: ${code}`);
  }
}

/** The API didn't answer at all (offline, server down). */
export class NetworkError extends Error {
  override name = 'NetworkError';
}

let onUnauthorized: (() => void) | null = null;

/** Called when the session has run out (a 401 on any call but GET /api/me). */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Sends a request and returns the JSON answer (undefined for 204). The body is sent as
 * JSON, or as is for a Blob (photo uploads, with its type as Content-Type).
 */
export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { Accept: 'application/json' } };
  if (body instanceof Blob) {
    init.body = body;
    (init.headers as Record<string, string>)['Content-Type'] = body.type;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : String(err));
  }
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    if (response.status === 401 && path !== '/api/me') onUnauthorized?.();
    const { error, ...details } = data ?? {};
    throw new ApiError(
      response.status,
      typeof error === 'string' ? error : `http_${response.status}`,
      details,
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T = void>(path: string) => request<T>('DELETE', path),
};

/** `?a=1&b=x` from the defined values, or '' when there are none. */
export function query(params: Record<string, string | number | undefined | null>): string {
  const entries = Object.entries(params).filter(
    (e): e is [string, string | number] => e[1] !== undefined && e[1] !== null,
  );
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : '';
}
