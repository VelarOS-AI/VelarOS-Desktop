import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'

/** 第一次重试的基础延迟。 */
const ConnectionRetryBaseDelayMs = 3_000
/** 退避封顶。超过这条线后不再翻倍，给瞬态故障留足缓冲又不让用户傻等。 */
const ConnectionRetryMaxDelayMs = 30_000
/** Jitter 上限（±）。多 worker 同时撞到 endpoint 时分散唤醒，避免羊群效应。 */
const ConnectionRetryJitterMs = 750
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

interface NonConnectionApiErrorMatcher {
  pattern: RegExp
  reason: string
}

/**
 * 命中以下匹配器即视为“鉴权/配额/上下文超限”类错误，不应重试。
 *
 * 使用 RegExp 而不是单纯字符串，是为了让分类对未来扩展（例如携带版本号
 * 的鉴权错误描述）保持稳定；reason 用于日志归因。
 */
const NonConnectionApiErrorMessageMatchers: NonConnectionApiErrorMatcher[] = [
  { pattern: /check your plan and billing/i, reason: 'billing' },
  { pattern: /context length/i, reason: 'context-length' },
  { pattern: /exceeded your current quota/i, reason: 'quota' },
  { pattern: /401\s+unauthorized/i, reason: 'unauthorized' },
  { pattern: /403\s+forbidden/i, reason: 'forbidden' },
  { pattern: /auth credentials/i, reason: 'authentication' },
  { pattern: /authentication/i, reason: 'authentication' },
  { pattern: /authorization/i, reason: 'authorization' },
  { pattern: /expired token/i, reason: 'expired-token' },
  { pattern: /forbidden/i, reason: 'forbidden' },
  { pattern: /incorrect api key/i, reason: 'invalid-api-key' },
  { pattern: /insufficient_quota/i, reason: 'quota' },
  { pattern: /invalid api key/i, reason: 'invalid-api-key' },
  { pattern: /invalid_api_key/i, reason: 'invalid-api-key' },
  { pattern: /jwt expired/i, reason: 'expired-token' },
  { pattern: /missing authentication header/i, reason: 'authentication' },
  { pattern: /not authorized/i, reason: 'unauthorized' },
  { pattern: /permission denied/i, reason: 'permission-denied' },
  { pattern: /permission_denied/i, reason: 'permission-denied' },
  { pattern: /rate limit/i, reason: 'rate-limit' },
  { pattern: /too many requests/i, reason: 'rate-limit' },
  { pattern: /unauthorized/i, reason: 'unauthorized' },
]

interface ConnectionRetryOptions {
  phase: 'stream' | 'query'
  turn: number | null
  abortSignal: AbortSignal
  hasVisibleOutput?: () => boolean
  hasToolUse?: () => boolean
  onRetry?: (error: AppError, attempt: number) => void
}

/**
 * RetryPolicy — 模型调用层的“瞬态网络错误”重试器。
 *
 * 与 ai-sdk 内置 retry 的关系：把 AiSdkMaxRetries 设为 0，重试由本 Helper 接管，
 * 以便：1) 在 turn 已经产生可见输出 / 工具调用时禁止重试（避免重复 emit），
 *       2) 用 fingerprint 精确区分“连接错误”（值得重试）与“鉴权/配额/上下文超限”（应直接抛）。
 *
 * 重试条件（shouldRetryConnectionError 全部满足才重试）：
 *  - abortSignal 未触发；
 *  - 错误不是 abort/cancelled；
 *  - 重试次数 ≤ MaxConnectionRetryAttempts（5 次）；
 *  - 当前 turn 还没有 visible output / tool use（参数校验失败例外，可能是流被截断）；
 *  - 错误 fingerprint 不命中显式的非连接错误（401/403/billing/quota/context length 等）；
 *  - 错误命中网络相关的 code / 关键词（ECONNRESET、socket hang up、timeout 等）。
 *
 * Abort 处理：waitForRetry 监听 abortSignal，触发时立即抛 EXECUTION_ABORTED，
 * 避免在用户已取消的情况下还在等下一次重试。
 */
class RetryPolicy {
  private readonly log = logRuntime.tag('RetryPolicy')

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
          turn: options.turn || undefined,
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

    // Tool argument schema failures can be caused by a truncated stream, so the
    // original heuristic let them retry even after visible output. But once a
    // tool call has already been emitted to the model history, replaying the
    // stream would duplicate tool-use entries and corrupt the conversation.
    // Therefore the `hasToolUse` check always wins, regardless of validation
    // failures.
    if (options.hasToolUse?.() ?? false) {
      return false
    }

    const isArgsValidationFailure = appError.message.includes('Tool arguments validation failed')

    if (!isArgsValidationFailure && (options.hasVisibleOutput?.() ?? false)) {
        return false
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
      'terminated',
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

  /**
   * 重试间隔：base × 2^(attempt-1) 指数退避，封顶 max；外加 ±jitter 分散并发请求时序。
   * 例：base=3s / max=30s / jitter=±750ms 时第 1/2/3/4/5 次约为 3s / 6s / 12s / 24s / 30s。
   */
  getRetryDelayMs(attempt: number): number {
    const exponent = Math.max(0, attempt - 1)
    const exponential = ConnectionRetryBaseDelayMs * 2 ** exponent
    const capped = Math.min(exponential, ConnectionRetryMaxDelayMs)
    const jitter = Math.floor((Math.random() * 2 - 1) * ConnectionRetryJitterMs)
    return Math.max(0, capped + jitter)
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

  // 5xx / 408 / 425 是网关或瞬时超时，应交给连接层重试；429 / 4xx 其它视为终止以避免对鉴权或配额错误硬撞。
  private isNonConnectionApiStatus(status: unknown): boolean {
    if (typeof status !== 'number') {
      return false
    }
    if (status >= 500 && status <= 599) {
      return false
    }
    if (status === 408 || status === 425) {
      return false
    }
    return status >= 400 && status <= 499
  }

  private isNonConnectionApiMessage(message: unknown): boolean {
    if (typeof message !== 'string') {
      return false
    }

    return NonConnectionApiErrorMessageMatchers.some(({ pattern }) => pattern.test(message))
  }

  private isAbortError(error: AppError): boolean {
    if (error.code === 'EXECUTION_ABORTED') {
      return true
    }

    const normalized = error.message.toLowerCase()
    return normalized.includes('abort') || normalized.includes('cancelled')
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

export {
  AiSdkMaxRetries,
  type ConnectionRetryOptions,
  MaxConnectionRetryAttempts,
  RetryPolicy,
}
export { RetryPolicy as AgentConnectionRetryHelper }
