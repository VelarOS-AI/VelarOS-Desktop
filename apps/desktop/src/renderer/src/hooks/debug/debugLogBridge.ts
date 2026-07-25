import { isEmpty, isString, Log, optionalWhen } from '@velaros-ai/core'
import type { LogRecord } from '@velaros-ai/core/logger'
import { createCallbackTransport } from '@velaros-ai/core/logger'

export interface DebugLogPanelRecord {
  id: string
  timestamp: number
  scope: string
  level: string
  message: string
  detail?: string
}

const MAX_LOG_RECORDS = 240

type DebugLogListener = () => void

let records: DebugLogPanelRecord[] = []
let publishedLogSnapshot: DebugLogPanelRecord[] = []
let logStoreRevision = 0
const listeners = new Set<DebugLogListener>()
let transportInstalled = false
let notifyScheduled = false
let isNotifyingListeners = false

function safeStringify(value: unknown): string {
  if (isString(value)) return value
  if (value instanceof Error) return value.stack ?? value.message

  try {
    return JSON.stringify(value)
  } catch {
    // arch-guard:silent-catch-ok 不可序列化日志值退回 String 表示
    return String(value)
  }
}

function formatLogRecord(record: LogRecord, index: number): DebugLogPanelRecord {
  if (record.kind === 'event') return {
      id: `log-event-${record.timestamp.getTime()}-${index}`,
      timestamp: record.timestamp.getTime(),
      scope: record.scope,
      level: 'event',
      message: record.name,
      detail: safeStringify(record.payload),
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
    detail: !isEmpty(detailParts) ? detailParts.join('\n') : undefined,
  }
}

function publishLogSnapshot(): void {
  publishedLogSnapshot = [...records]
  logStoreRevision += 1
}

function dispatchSnapshot(): void {
  if (isNotifyingListeners) return

  isNotifyingListeners = true
  try {
    listeners.forEach((listener) => listener())
  } finally {
    isNotifyingListeners = false
  }
}

/** 在当前调用栈之后派发快照，避免渲染或日志写入时出现嵌套更新。 */
function scheduleNotify(): void {
  if (notifyScheduled) return
  notifyScheduled = true
  queueMicrotask(() => {
    notifyScheduled = false
    publishLogSnapshot()
    dispatchSnapshot()
  })
}

function appendRecord(record: LogRecord): void {
  records = [...records.slice(-(MAX_LOG_RECORDS - 1)), formatLogRecord(record, records.length)]
  scheduleNotify()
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

export function getDebugLogStoreRevision(): number {
  return logStoreRevision
}

export function getDebugLogRecords(): DebugLogPanelRecord[] {
  return publishedLogSnapshot
}

export function subscribeDebugLogRecords(listener: DebugLogListener): () => void {
  ensureDebugLogBridgeInstalled()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
