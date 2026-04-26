import { mergeContext, mergeErrorOptions } from './helpers'
import type { LogContext, LogErrorOptions, LogLevel, ScopedLog } from './types'
import type { LogRuntime } from './runtime'

export class Logger implements ScopedLog {
  constructor(
    private readonly runtime: LogRuntime,
    readonly scope: string,
    private readonly context: LogContext = {},
  ) {}

  child(scope: string, context: LogContext = {}): Logger {
    return new Logger(
      this.runtime,
      this.scope.trim() ? `${this.scope}:${scope}` : scope,
      mergeContext(this.context, context),
    )
  }

  withContext(context: LogContext): Logger {
    return new Logger(this.runtime, this.scope, mergeContext(this.context, context))
  }

  trace(message: string, ...args: unknown[]): void {
    this.write('trace', message, args)
  }

  debug(message: string, ...args: unknown[]): void {
    this.write('debug', message, args)
  }

  info(message: string, ...args: unknown[]): void {
    this.write('info', message, args)
  }

  success(message: string, ...args: unknown[]): void {
    this.write('success', message, args)
  }

  warn(message: string, ...args: unknown[]): void {
    this.write('warn', message, args)
  }

  error(message: string, ...args: unknown[]): void {
    this.write('error', message, args)
  }

  fatal(message: string, ...args: unknown[]): void {
    this.write('fatal', message, args)
  }

  caught(message: string, error: unknown, ...args: unknown[]): void {
    this.runtime.writeMessage({
      level: 'error',
      scope: this.scope,
      message,
      args,
      context: this.context,
      error,
    })
  }

  event(name: string, payload: LogContext = {}): void {
    this.runtime.writeEvent({
      scope: this.scope,
      name,
      payload,
      context: this.context,
    })
  }

  check(condition: unknown, message: string, options: LogErrorOptions = {}): void {
    if (condition) return
    throw this.runtime.createAssertionError(this.scope, message, mergeErrorOptions(this.context, options))
  }

  ensure<T>(value: T, message: string, options: LogErrorOptions = {}): NonNullable<T> {
    if (value !== undefined && value !== null) {
      return value as NonNullable<T>
    }

    throw this.runtime.createAssertionError(this.scope, message, mergeErrorOptions(this.context, options))
  }

  fail(message: string, options: LogErrorOptions = {}): never {
    throw this.runtime.createFailureError(this.scope, message, mergeErrorOptions(this.context, options))
  }

  private write(level: LogLevel, message: string, args: unknown[]): void {
    this.runtime.writeMessage({
      level,
      scope: this.scope,
      message,
      args,
      context: this.context,
    })
  }
}

export class Loggable {
  protected readonly log: Logger

  constructor(scope?: string, context: LogContext = {}) {
    this.log = Log.tag(scope ?? new.target.name, context) as Logger
  }
}
