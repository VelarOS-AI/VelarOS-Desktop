import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

import { isBigInt, isFunction, isNotNull, isObject, isSymbol } from '@velaros/core/typeGuards'

import type { LogLevel, LogRecord, LogTransport } from '@shared/logger'

export interface FileLogOptions {
  id?: string
  filePath: string
  minLevel?: LogLevel
  accepts?: LogTransport['accepts']
}

export function resolveMainLogLevel(isDevelopment: boolean): LogLevel {
  return isDevelopment ? 'trace' : 'warn'
}

/**
 * 创建一个把日志按行追加到指定文件的 LogTransport。
 *
 * 写入用一个串行 Promise queue 保证顺序、并避免并发 appendFile 导致行交错。
 * 首次写入时按需创建目录；序列化时会处理循环引用、Error、Symbol、bigint、Function 等不可 JSON.stringify 的值。
 * flush() / dispose() 都只等待当前队列完成，因为底层 appendFile 写入即落盘。
 */
export function createFileLogTransport(
  options: FileLogOptions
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
  const messageRecord = record as LogRecord & { error?: unknown }

  return JSON.stringify(
    {
      ...record,
      timestamp: record.timestamp.toISOString(),
      error: optionalWhenLazy(record.kind === 'message', () => serializeDynamic(messageRecord.error)),
    },
    createReplacer(seen)
  )
}

function serializeDynamic(value: any): any {
  if (value instanceof Error) {
    return serializeError(value)
  }
  return value
}

function createReplacer(seen: WeakSet<object>) {
  return (_key: string, value: any): any => {
    if (value instanceof Error) {
      return serializeError(value)
    }
    if (isBigInt(value)) {
      return value.toString()
    }
    if (isFunction(value)) {
      return `[Function ${value.name || 'anonymous'}]`
    }
    if (isSymbol(value)) {
      return value.toString()
    }
    if (isObject(value) && isNotNull(value)) {
      if (seen.has(value)) {
        return '[Circular]'
      }
      seen.add(value)
    }
    return value
  }
}

function serializeError(error: Error): Record<string, any> {
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
  }
}
