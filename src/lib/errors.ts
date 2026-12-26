export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_PASSWORD'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'BAD_ORIGIN'
  | 'USERNAME_TAKEN'
  | 'USERNAME_PENDING'
  | 'EMAIL_UNAVAILABLE'
  | 'ACCOUNT_LOCKED'
  | 'RATE_LIMITED'
  | 'REGISTRATION_CLOSED'
  | 'TOKEN_INVALID'
  | 'MAIL_NOT_CONFIGURED'
  | 'NOT_FOUND'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL'

export class AppError extends Error {
  readonly code: ErrorCode
  readonly status: number
  readonly details?: Record<string, unknown>
  readonly retryAfter?: number

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    options: { details?: Record<string, unknown>; retryAfter?: number } = {},
  ) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.status = status
    this.details = options.details
    this.retryAfter = options.retryAfter
  }
}
