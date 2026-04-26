/**
 * 统一错误类型
 *
 * 使用方式：
 *   throw new AppError('NETWORK', '请求超时')
 *   throw AppError.from(unknownError, 'IPC')
 */

export type ErrorCode =
  | 'UNKNOWN'
  | 'NETWORK'
  | 'IPC'
  | 'PERMISSION'
  | 'PLATFORM'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'TIMEOUT'
  | 'LOG_FAILURE'
  | 'LOG_ASSERTION'
  | (string & {})

export type ErrorContext = Record<string, unknown>

export interface AppErrorOptions {
  code?: ErrorCode
  cause?: unknown
  context?: ErrorContext
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly cause?: unknown
  readonly context: ErrorContext

  constructor(code: ErrorCode, message: string, cause?: unknown, context: ErrorContext = {}) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.cause = cause
    this.context = context
  }

  /** 从未知 catch 值构造 AppError */
  static from(err: unknown, code: ErrorCode = 'UNKNOWN'): AppError {
    if (err instanceof AppError) return err
    if (this.isSerializedError(err)) {
      return new AppError(err.code, err.message, undefined, err.context ?? {})
    }
    const message = this.getMessage(err)
    return new AppError(code, message, err)
  }

  static getMessage(err: unknown): string {
    if (this.isSerializedError(err)) {
      return err.message
    }

    if (err instanceof Error) {
      return err.message
    }

    return String(err)
  }

  /** 序列化为可跨 IPC 传输的纯对象 */
  toJSON(): SerializedError {
    return {
      code: this.code,
      message: this.message,
      context: Object.keys(this.context).length ? this.context : undefined,
    }
  }

  static fromJSON(obj: SerializedError): AppError {
    return new AppError(obj.code, obj.message, undefined, obj.context ?? {})
  }

  private static isSerializedError(value: unknown): value is SerializedError {
    return typeof value === 'object'
      && value !== null
      && 'code' in value
      && 'message' in value
      && typeof (value as { code: unknown }).code === 'string'
      && typeof (value as { message: unknown }).message === 'string'
      && (
        !('context' in value)
        || typeof (value as { context: unknown }).context === 'object'
        || (value as { context: unknown }).context === undefined
        || (value as { context: unknown }).context === null
      )
  }
}

export interface SerializedError {
  code: ErrorCode
  message: string
  context?: ErrorContext
}
