/** An error answered by the API, or a network failure (`status` undefined). */
export class EncardataError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly docs?: string;
  readonly body?: unknown;
  /** Seconds, from the `Retry-After` header of a 429. */
  readonly retryAfter?: number;

  constructor(message: string, opts: { code?: string; status?: number; docs?: string; body?: unknown; retryAfter?: number } = {}) {
    super(message);
    this.name = new.target.name;
    this.code = opts.code ?? "error";
    this.status = opts.status;
    this.docs = opts.docs;
    this.body = opts.body;
    this.retryAfter = opts.retryAfter;
  }
}

/** Missing, invalid or suspended key. */
export class AuthenticationError extends EncardataError {}
/** The feature needs a higher plan (`plan_upgrade_required`, `result_window_exceeded`). */
export class PlanError extends EncardataError {}
/** Per-minute burst (`rate_limited`) or daily quota (`daily_quota_exceeded`). */
export class RateLimitError extends EncardataError {}
export class NotFoundError extends EncardataError {}
export class ValidationError extends EncardataError {}
/** The /changes cursor is older than 30 days (410). */
export class CursorExpiredError extends EncardataError {}

const BY_CODE: Record<string, typeof EncardataError> = {
  missing_api_key: AuthenticationError,
  invalid_api_key: AuthenticationError,
  client_suspended: AuthenticationError,
  plan_upgrade_required: PlanError,
  result_window_exceeded: PlanError,
  rate_limited: RateLimitError,
  daily_quota_exceeded: RateLimitError,
  not_found: NotFoundError,
  validation_failed: ValidationError,
  cursor_expired: CursorExpiredError,
};

const BY_STATUS: Record<number, typeof EncardataError> = {
  401: AuthenticationError,
  404: NotFoundError,
  410: CursorExpiredError,
  422: ValidationError,
  429: RateLimitError,
};

export function errorFor(status: number, body: unknown, retryAfter?: number): EncardataError {
  const err = (body && typeof body === "object" ? (body as { error?: unknown }).error : undefined) as
    | { code?: string; message?: string; docs?: string }
    | undefined;
  const code = err?.code ?? "http_error";
  const message = err?.message ?? `HTTP ${status}`;
  const Cls = BY_CODE[code] ?? BY_STATUS[status] ?? EncardataError;
  return new Cls(message, { code, status, docs: err?.docs, body, retryAfter });
}
