import { appendFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

import { isBigInt, isFunction, isNotNull, isObject, isSymbol } from '@velaros/core/typeGuards'

import type { LogLevel, LogRecord, LogTransport } from '@shared/logger'
import type { BackendLogNotificationEvent } from '@shared/types'

import { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import { typedIpc } from '../ipc/TypedIpc'

export interface FileLogOptions {
  id?: string
  filePath: string
  minLevel?: LogLevel
  accepts?: LogTransport['accepts']
}

/** Electron 主进程文件日志 transport 与级别策略。 */
class MainFileLog {
  public resolveMainLogLevel(isDevelopment: boolean): LogLevel {
    return isDevelopment ? 'trace' : 'warn'
  }

  public createTransport(options: FileLogOptions): LogTransport {
    const id = options.id ?? 'electron-file'
    let initialized = false
    let queue = Promise.resolve()

    const ensureDirectory = async (): Promise<void> => {
      if (initialized) return
      await mkdir(dirname(options.filePath), { recursive: true })
      initialized = true
    }

    return {
      id,
      minLevel: options.minLevel,
      accepts: options.accepts,
      write: (record: LogRecord): Promise<void> => {
        queue = queue.then(async () => {
          await ensureDirectory()
          await appendFile(options.filePath, `${this.serializeRecord(record)}\n`, 'utf8')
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

  private serializeRecord(record: LogRecord): string {
    const seen = new WeakSet<object>()
    const messageRecord = record as LogRecord & { error?: unknown }

    return JSON.stringify(
      {
        ...record,
        timestamp: record.timestamp.toISOString(),
        error: record.kind === 'message' ? this.serializeDynamic(messageRecord.error) : undefined,
      },
      this.createReplacer(seen)
    )
  }

  private serializeDynamic(value: any): any {
    if (value instanceof Error) {
      return this.serializeError(value)
    }
    return value
  }

  private createReplacer(seen: WeakSet<object>) {
    return (_key: string, value: any): any => {
      if (value instanceof Error) {
        return this.serializeError(value)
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

  private serializeError(error: Error): Record<string, any> {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    }
  }
}

const mainFileLog = new MainFileLog()

/** 主进程 warn/error/fatal 日志 → renderer 通知条。 */
class BackendLogNotificationTransport {
  private readonly transportId = 'electron-backend-log-notification'
  private readonly maxTitleLength = 180
  private readonly visibleLevels = new Set<LogLevel>(['warn', 'error', 'fatal'])

  public createTransport(): LogTransport {
    return {
      id: this.transportId,
      minLevel: 'warn',
      accepts: (record) => record.kind === 'message',
      write: (record) => {
        if (record.kind !== 'message' || !this.visibleLevels.has(record.level)) {
          return
        }

        const event = this.createEvent(record)
        if (!event) {
          return
        }

        for (const window of BrowserWindow.getAllWindows()) {
          if (window.isDestroyed() || window.webContents.isDestroyed()) {
            continue
          }

          try {
            typedIpc.renderer.send(
              window.webContents,
              IpcChannel.App_BackendLogNotification,
              event
            )
          } catch {
            // arch-guard:silent-catch-ok 日志通知通道不能反向影响主日志写入链路。
          }
        }
      },
    }
  }

  private createEvent(record: LogRecord & { kind: 'message' }): Nullable<BackendLogNotificationEvent> {
    const title = this.normalizeTitle(record.message)
    if (!title) {
      return null
    }

    const level = record.level === 'warn' ? 'warn' : record.level === 'fatal' ? 'fatal' : 'error'

    return {
      id: `${record.timestamp.getTime()}-${record.scope}-${record.level}`,
      title,
      tone: level === 'warn' ? 'warning' : 'error',
      level,
      scope: record.scope,
      timestamp: record.timestamp.getTime(),
    }
  }

  private normalizeTitle(message: string): string {
    const normalized = message.trim().replace(/\s+/g, ' ')
    if (normalized.length <= this.maxTitleLength) {
      return normalized
    }

    return `${normalized.slice(0, this.maxTitleLength - 3).trimEnd()}...`
  }
}

const backendLogNotificationTransport = new BackendLogNotificationTransport()

export {
  backendLogNotificationTransport,
  BackendLogNotificationTransport,
  mainFileLog,
  MainFileLog,
}
