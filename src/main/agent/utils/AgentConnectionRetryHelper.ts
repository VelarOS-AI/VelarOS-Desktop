import { AppError } from '@shared/error'

const ConnectionRetryDelayMs = 3_000
const MaxConnectionRetryAttempts = 5
const AiSdkMaxRetries = 0

const NonConnectionApiErrorCodes = new Set([
  'authentication_error',
  'bad_request',
  'billing_error',
  'billing_hard_limit_reached',
  'content_policy_violation',
  'context_length_exceeded',
  'forbidden',
  'insufficient_quota',
  'invalid_api_key',
  'invalid_prompt',
  'invalid_request_error',
  'model_not_available',
  'model_not_found',
  'not_found',
  'not_found_error',
  'permission_denied',
  'permission_error',
  'rate_limit_error',
  'rate_limit_exceeded',
  'unauthorized',
  'unsupported_parameter',
])

const NonConnectionApiErrorMessageKeywords = [
  'check your plan and billing',
  'context length',
  'exceeded your current quota',
  '401 unauthorized',
  '403 forbidden',
  'auth credentials',
  'authentication',
  'authorization',
  'expired token',
  'forbidden',
  'incorrect api key',
  'insufficient_quota',
  'invalid api key',
  'invalid_api_key',
  'jwt expired',
  'missing authentication header',
  'not authorized',
  'permission denied',
  'permission_denied',
  'rate limit',
  'too many requests',
  'unauthorized',
]

interface ConnectionRetryOptions {
  phase: 'stream' | 'query'
  turn: number | null
  abortSignal: AbortSignal
  hasVisibleOutput?: () => boolean
  hasToolUse?: () => boolean
  onRetry?: (error: AppError, attempt: number) => void
}

class AgentConnectionRetryHelper {
  private readonly log = Log.tag('AgentConnectionRetryHelper')

  async runWithConnectionRetry<T>(
    operation: () => Promise<T>,
    options: ConnectionRetryOptions
  ): Promise<T> {
    let attempt = 1

    while (true) {
      try {
        return await operation()
      } catch (error) {
        if (!this.shouldRetryConnectionError(error, attempt, options)) {
          throw error
        }

        const delayMs = this.getRetryDelayMs(attempt)
        const appError = AppError.from(error)
        options.onRetry?.(appError, attempt)
        this.log.warn('transient model connection issue, retrying', {
          phase: options.phase,
          turn: options.turn ?? undefined,
          attempt,
          delayMs,
          code: appError.code,
          message: appError.message,
        })
        await this.waitForRetry(delayMs, options.abortSignal)
        attempt += 1
      }
    }
  }

  shouldRetryConnectionError(
    error: unknown,
    attempt: number,
    options: {
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
    }
  ): boolean {
    if (options.abortSignal.aborted) {
      return false
    }

    const appError = AppError.from(error)
    if (this.isAbortError(appError)) {
      return false
    }

    if (attempt > MaxConnectionRetryAttempts) {
      return false
    }

    // Tool argument schema failures can be caused by a truncated stream, so
    // retry even if the turn already observed visible output or tool use.
    const isArgsValidationFailure = appError.message.includes('Tool arguments validation failed')

    if (!isArgsValidationFailure) {
      if ((options.hasVisibleOutput?.() ?? false) || (options.hasToolUse?.() ?? false)) {
        return false
      }
    }

    if (
      this.hasExplicitNonConnectionApiFailure(error) ||
      this.hasExplicitNonConnectionApiFailure(appError)
    ) {
      return false
    }

    return this.isTransientConnectionError(appError)
  }

  isTransientConnectionError(error: AppError): boolean {
    if (this.hasExplicitNonConnectionApiFailure(error)) {
      return false
    }

    if (error.code === 'NETWORK' || error.code === 'TIMEOUT') {
      return true
    }

    const fingerprint = this.buildErrorFingerprint(error).toLowerCase()
    if (!fingerprint) {
      return false
    }

    return [
      'network error',
      'connection error',
      'connection reset',
      'connection closed',
      'connection lost',
      'cannot connect to api',
      'disconnected',
      'other side closed',
      'socket hang up',
      'socket closed',
      'secure tls connection',
      'tls connection',
      'fetch failed',
      'stream closed',
      'stream disconnected',
      'server disconnected',
      'broken pipe',
      'unexpected eof',
      'econnreset',
      'ehostunreach',
      'enotfound',
      'eai_again',
      'etimedout',
      'timed out',
      'timeout',
      'und_err_socket',
    ].some((keyword) => fingerprint.includes(keyword))
  }

  buildErrorFingerprint(error: unknown, depth = 0): string {
    if (depth > 4 || error == null) {
      return ''
    }

    if (typeof error === 'string') {
      return error
    }

    if (typeof error === 'number' || typeof error === 'boolean') {
      return String(error)
    }

    if (error instanceof Error) {
      const withCause = error as Error & {
        code?: unknown
        cause?: unknown
        lastError?: unknown
        errors?: unknown
      }
      return [
        error.name,
        error.message,
        typeof withCause.code === 'string' ? withCause.code : null,
        this.buildErrorFingerprint(withCause.cause, depth + 1),
        this.buildErrorFingerprint(withCause.lastError, depth + 1),
        Array.isArray(withCause.errors)
          ? withCause.errors
              .map((nestedError) => this.buildErrorFingerprint(nestedError, depth + 1))
              .filter(Boolean)
              .join(' ')
          : null,
      ]
        .filter(Boolean)
        .join(' ')
    }

    if (typeof error === 'object') {
      const record = error as Record<string, unknown>
      return [
        typeof record.name === 'string' ? record.name : null,
        typeof record.type === 'string' ? record.type : null,
        typeof record.code === 'string' ? record.code : null,
        typeof record.message === 'string' ? record.message : null,
        typeof record.status === 'number' ? String(record.status) : null,
        typeof record.statusCode === 'number' ? String(record.statusCode) : null,
        this.buildErrorFingerprint(record.cause, depth + 1),
        this.buildErrorFingerprint(record.error, depth + 1),
        this.buildErrorFingerprint(record.lastError, depth + 1),
        Array.isArray(record.errors)
          ? record.errors
              .map((nestedError) => this.buildErrorFingerprint(nestedError, depth + 1))
              .filter(Boolean)
              .join(' ')
          : null,
      ]
        .filter(Boolean)
        .join(' ')
    }

    return String(error)
  }

  getRetryDelayMs(_attempt: number): number {
    return ConnectionRetryDelayMs
  }

  private hasExplicitNonConnectionApiFailure(error: unknown, depth = 0): boolean {
    if (depth > 5 || error == null) {
      return false
    }

    if (typeof error === 'string') {
      return this.isNonConnectionApiMessage(error)
    }

    if (typeof error !== 'object') {
      return false
    }

    if (Array.isArray(error)) {
      return error.some((item) => this.hasExplicitNonConnectionApiFailure(item, depth + 1))
    }

    if (error instanceof Error) {
      const withDetails = error as Error & {
        code?: unknown
        type?: unknown
        status?: unknown
        statusCode?: unknown
        cause?: unknown
        error?: unknown
        lastError?: unknown
        errors?: unknown
      }

      return (
        this.isNonConnectionApiCode(withDetails.code) ||
        this.isNonConnectionApiCode(withDetails.type) ||
        this.isNonConnectionApiStatus(withDetails.status) ||
        this.isNonConnectionApiStatus(withDetails.statusCode) ||
        this.isNonConnectionApiMessage(error.message) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.cause, depth + 1) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.error, depth + 1) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.lastError, depth + 1) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.errors, depth + 1)
      )
    }

    const record = error as Record<string, unknown>
    return (
      this.isNonConnectionApiCode(record.code) ||
      this.isNonConnectionApiCode(record.type) ||
      this.isNonConnectionApiStatus(record.status) ||
      this.isNonConnectionApiStatus(record.statusCode) ||
      this.isNonConnectionApiMessage(record.message) ||
      this.hasExplicitNonConnectionApiFailure(record.error, depth + 1) ||
      this.hasExplicitNonConnectionApiFailure(record.cause, depth + 1) ||
      this.hasExplicitNonConnectionApiFailure(record.lastError, depth + 1) ||
      this.hasExplicitNonConnectionApiFailure(record.errors, depth + 1)
    )
  }

  private isNonConnectionApiCode(code: unknown): boolean {
    return typeof code === 'string' && NonConnectionApiErrorCodes.has(code.trim().toLowerCase())
  }

  private isNonConnectionApiStatus(status: unknown): boolean {
    return typeof status === 'number' && status >= 400 && status <= 599
  }

  private isNonConnectionApiMessage(message: unknown): boolean {
    if (typeof message !== 'string') {
      return false
    }

    const normalized = message.toLowerCase()
    return NonConnectionApiErrorMessageKeywords.some((keyword) => normalized.includes(keyword))
  }

  private isAbortError(error: AppError): boolean {
    if (error.code === 'EXECUTION_ABORTED') {
      return true
    }

    const normalized = error.message.toLowerCase()
    return (
      normalized.includes('abort') ||
      normalized.includes('cancelled') ||
      normalized.includes('terminated')
    )
  }

  private async waitForRetry(delayMs: number, abortSignal: AbortSignal): Promise<void> {
    if (abortSignal.aborted) {
      throw new AppError('EXECUTION_ABORTED', '运行被终止')
    }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        abortSignal.removeEventListener('abort', onAbort)
        resolve()
      }, delayMs)

      const onAbort = () => {
        clearTimeout(timer)
        abortSignal.removeEventListener('abort', onAbort)
        reject(new AppError('EXECUTION_ABORTED', '运行被终止'))
      }

      abortSignal.addEventListener('abort', onAbort, { once: true })
    })
  }
}

export { AgentConnectionRetryHelper, AiSdkMaxRetries, MaxConnectionRetryAttempts }
