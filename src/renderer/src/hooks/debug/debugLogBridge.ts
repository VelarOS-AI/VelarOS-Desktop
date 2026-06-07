import { createCallbackTransport } from '@velaros/core/logger'
import type { LogRecord } from '@velaros/core/logger'

export interface DebugLogPanelRecord {
  id: string
  timestamp: number
  scope: string
  level: string
  message: string
  detail?: string
}

const MAX_LOG_RECORDS = 240

type DebugLogListener = (records: DebugLogPanelRecord[]) => void

let records: DebugLogPanelRecord[] = []
const listeners = new Set<DebugLogListener>()
let transportInstalled = false

function safeStringify(value: unknown): string {
  if (isString(value)) return value
  if (value instanceof Error) return value.stack ?? value.message

  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function formatLogRecord(record: LogRecord, index: number): DebugLogPanelRecord {
  if (record.kind === 'event') {
    return {
      id: `log-event-${record.timestamp.getTime()}-${index}`,
      timestamp: record.timestamp.getTime(),
      scope: record.scope,
      level: 'event',
      message: record.name,
      detail: safeStringify(record.payload),
    }
  }

  const detailParts = [
    ...record.args.map((arg) => safeStringify(arg)),
    optionalWhen(record.error, () => safeStringify(record.error)),
  ].filter((part): part is string => !!part)

  return {
    id: `log-${record.timestamp.getTime()}-${index}`,
    timestamp: record.timestamp.getTime(),
    scope: record.scope,
    level: record.level,
    message: record.message,
    detail: detailParts.length ? detailParts.join('\n') : undefined,
  }
}

function notify(): void {
  const snapshot = [...records]
  listeners.forEach((listener) => listener(snapshot))
}

function appendRecord(record: LogRecord): void {
  records = [...records.slice(-(MAX_LOG_RECORDS - 1)), formatLogRecord(record, records.length)]
  notify()
}

export function ensureDebugLogBridgeInstalled(): void {
  if (transportInstalled) return

  Log.tryAddTransport(
    createCallbackTransport({
      id: 'unified-debug-panel',
      write: appendRecord,
    })
  )
  transportInstalled = true
}

export function getDebugLogRecords(): DebugLogPanelRecord[] {
  return [...records]
}

export function subscribeDebugLogRecords(listener: DebugLogListener): () => void {
  ensureDebugLogBridgeInstalled()
  listeners.add(listener)
  listener([...records])
  return () => {
    listeners.delete(listener)
  }
}
