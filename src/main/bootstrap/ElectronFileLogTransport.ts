import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import type { LogLevel, LogRecord, LogTransport } from '@shared/logger'

export interface ElectronFileLogTransportOptions {
  id?: string
  filePath: string
  minLevel?: LogLevel
  accepts?: LogTransport['accepts']
}

export function createElectronFileLogTransport(
  options: ElectronFileLogTransportOptions
): LogTransport {
  const id = options.id ?? 'electron-file'
  let initialized = false
  let queue = Promise.resolve()

  async function ensureDirectory(): Promise<void> {
    if (initialized) return
    await mkdir(path.dirname(options.filePath), { recursive: true })
    initialized = true
  }

  return {
    id,
    minLevel: options.minLevel,
    accepts: options.accepts,
    write(record: LogRecord): Promise<void> {
      queue = queue.then(async () => {
        await ensureDirectory()
        await appendFile(options.filePath, `${serializeRecord(record)}\n`, 'utf8')
      })
      return queue
    },
    flush(): Promise<void> {
      return queue
    },
    dispose(): Promise<void> {
      return queue
    },
  }
}

function serializeRecord(record: LogRecord): string {
  const seen = new WeakSet<object>()

  return JSON.stringify(
    {
      ...record,
      timestamp: record.timestamp.toISOString(),
      error: record.kind === 'message' ? serializeUnknown(record.error) : undefined,
    },
    createReplacer(seen)
  )
}

function serializeUnknown(value: unknown): unknown {
  if (value instanceof Error) {
    return serializeError(value)
  }
  return value
}

function createReplacer(seen: WeakSet<object>) {
  return (_key: string, value: unknown): unknown => {
    if (value instanceof Error) {
      return serializeError(value)
    }
    if (typeof value === 'bigint') {
      return value.toString()
    }
    if (typeof value === 'function') {
      return `[Function ${value.name || 'anonymous'}]`
    }
    if (typeof value === 'symbol') {
      return value.toString()
    }
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) {
        return '[Circular]'
      }
      seen.add(value)
    }
    return value
  }
}

function serializeError(error: Error): Record<string, unknown> {
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
  }
}
