import type {
  LogContext,
  LogEnvironment,
  LogErrorOptions,
  LogLevel,
  LogMessageRecord,
  LogPlatform,
  LogRecord,
  LogTransport,
} from './types'

export const LEVEL_TO_NUMERIC: Record<LogLevel, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  success: 2,
  warn: 3,
  error: 4,
  fatal: 5,
}

export const LEVEL_TO_CONSOLE_METHOD: Record<LogLevel, 'log' | 'info' | 'warn' | 'error'> = {
  trace: 'log',
  debug: 'log',
  info: 'info',
  success: 'info',
  warn: 'warn',
  error: 'error',
  fatal: 'error',
}

export const LEVEL_TO_PREFIX: Record<LogLevel, string> = {
  trace: '[TRC]',
  debug: '[DBG]',
  info: '[INF]',
  success: '[SUC]',
  warn: '[WRN]',
  error: '[ERR]',
  fatal: '[FTL]',
}

type ImportMetaEnv = {
  DEV?: boolean
  PROD?: boolean
  MODE?: string
}

export function detectEnvironment(): LogEnvironment {
  const metaEnv = (import.meta as ImportMeta & { env?: ImportMetaEnv }).env
  const mode = typeof metaEnv?.MODE === 'string' ? metaEnv.MODE : undefined
  const nodeEnv = getGlobalProcess()?.env?.NODE_ENV

  if (mode === 'test' || nodeEnv === 'test') return 'test'
  if (mode === 'production' || metaEnv?.PROD || nodeEnv === 'production') return 'production'
  return 'development'
}

export function detectPlatform(): LogPlatform {
  const processRef = getGlobalProcess()
  const globalRef = globalThis as {
    window?: unknown
    document?: unknown
    self?: unknown
  }

  if (processRef?.versions?.electron) {
    return processRef.type === 'renderer' ? 'electron-renderer' : 'electron-main'
  }
  if (typeof globalRef.window !== 'undefined' && typeof globalRef.document !== 'undefined') {
    return 'browser'
  }
  if (typeof globalRef.self !== 'undefined' && typeof globalRef.window === 'undefined') {
    return 'worker'
  }
  if (processRef?.versions?.node) {
    return 'node'
  }
  return 'unknown'
}

export function detectLevel(environment: LogEnvironment): LogLevel {
  return environment === 'development' ? 'debug' : 'info'
}

export function shouldDispatch(record: LogRecord, transport: LogTransport): boolean {
  if (transport.enabled === false) return false
  if (transport.accepts && !transport.accepts(record)) return false
  if (record.kind === 'message' && transport.minLevel) {
    return LEVEL_TO_NUMERIC[record.level] >= LEVEL_TO_NUMERIC[transport.minLevel]
  }
  return true
}

export function mergeContext(...parts: Array<LogContext | undefined>): LogContext {
  return Object.assign({}, ...filterDefined(parts))
}

export function mergeErrorOptions(baseContext: LogContext, options: LogErrorOptions): LogErrorOptions {
  return {
    ...options,
    context: mergeContext(baseContext, options.context),
  }
}

export function buildConsolePayload(record: LogMessageRecord): unknown[] {
  const payload: unknown[] = [record.message]

  if (record.args.length) {
    payload.push(...record.args)
  }

  if (record.error !== undefined) {
    payload.push(record.error)
  }

  if (Object.keys(record.context).length) {
    payload.push({ context: record.context })
  }

  return payload
}

export function formatTimestamp(date: Date): string {
  return date.toTimeString().slice(0, 8)
}

export function getGlobalProcess():
  | {
      env?: Record<string, string | undefined>
      versions?: Record<string, string | undefined>
      type?: string
    }
  | undefined {
  return typeof globalThis === 'undefined'
    ? undefined
    : (globalThis as {
        process?: {
          env?: Record<string, string | undefined>
          versions?: Record<string, string | undefined>
          type?: string
        }
      }).process
}

export function isPromiseLike(value: unknown): value is PromiseLike<void> {
  return typeof value === 'object'
    && value !== null
    && typeof (value as PromiseLike<void>).then === 'function'
}

export function filterDefined<T>(values: Array<T | undefined>): T[] {
  return values.filter((value): value is T => value !== undefined)
}
