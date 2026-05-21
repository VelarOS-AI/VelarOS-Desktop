import { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import type { LogLevel, LogMessageRecord, LogRecord, LogTransport } from '@shared/logger'
import type { BackendLogNotificationEvent } from '@shared/types'

import { typedIpc } from '../ipc/TypedIpc'

const BackendLogNotificationTransportId = 'electron-backend-log-notification'
const MaxNotificationTitleLength = 180
const VisibleLevels = new Set<LogLevel>(['warn', 'error', 'fatal'])

function createBackendLogNotificationTransport(): LogTransport {
  return {
    id: BackendLogNotificationTransportId,
    minLevel: 'warn',
    accepts: (record) => record.kind === 'message',
    write: (record) => {
      if (record.kind !== 'message' || !VisibleLevels.has(record.level)) {
        return
      }

      const event = createBackendLogNotificationEvent(record)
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

function createBackendLogNotificationEvent(
  record: LogMessageRecord
): Nullable<BackendLogNotificationEvent> {
  const title = normalizeNotificationTitle(record.message)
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

function normalizeNotificationTitle(message: string): string {
  const normalized = message.trim().replace(/\s+/g, ' ')
  if (normalized.length <= MaxNotificationTitleLength) {
    return normalized
  }

  return `${normalized.slice(0, MaxNotificationTitleLength - 3).trimEnd()}...`
}

export { createBackendLogNotificationTransport }
