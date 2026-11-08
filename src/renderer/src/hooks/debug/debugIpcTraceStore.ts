import { trimmedStringOrEmpty } from '@velaros-ai/velaros/core'

import type { DebugIpcTapEvent } from './debugTraceTypes'

// 当前窗口的诊断尾窗，按成员筛选展示，不属于会话持久状态。
const MAX_IPC_EVENTS = 200

let entries: DebugIpcTapEvent[] = []
const listeners = new Set<() => void>()
let storeRevision = 0

export function getDebugTraceStoreRevision(): number {
  return storeRevision
}

function emit(): void {
  storeRevision += 1
  listeners.forEach((listener) => listener())
}

export function appendDebugIpcEntry(entry: DebugIpcTapEvent): void {
  const sessionId = entry.sessionId.trim()
  entries = [...entries.slice(-(MAX_IPC_EVENTS - 1)), { ...entry, sessionId }]
  emit()
}

export function getDebugIpcEntries(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...entries]

  return entries.filter((entry) => entry.sessionId === normalizedSessionId)
}

export function subscribeDebugTraceStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
